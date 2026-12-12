/**
 * Associative recall: from the requirement IDs a request names, follow the stored traceability
 * links. Search finds rows that read alike; this finds rows that depend on each other.
 */
// Generous, because words such as S3 or SHA-256 look like IDs too and must not crowd real ones out.
export const MAX_NAMED_REQUIREMENT_IDS = 100;
export const LINK_HOPS = 2;
export const MAX_LINKED_ROWS = 60;

// Written IDs end in a number (URS-014, FR-A-7.2). Generated ones are a prefix and an 8 digit hex
// hash (FR-CEDC511E), with a number after it when the same text appears twice.
export const REQUIREMENT_ID_PATTERN = String.raw`(?:[A-Z][A-Z0-9]{0,19}-[0-9A-F]{8}(?:-\d+)?|[A-Z][A-Z0-9]{0,9}(?:-[A-Z0-9]{1,10})*-?\d+(?:\.\d+)*)`;
const REQUIREMENT_ID = new RegExp(String.raw`\b${REQUIREMENT_ID_PATTERN}\b`, 'g');

export const extractRequirementIds = (text) => (
    [...new Set(String(text || '').match(REQUIREMENT_ID) || [])].slice(0, MAX_NAMED_REQUIREMENT_IDS)
);

/**
 * One entry per requirement per document, from that document's newest version only. A long
 * requirement is stored in parts, so an entry can hold several rows: the statement's parts, or
 * the detail rows when there is no statement.
 */
const requirementsIn = (index) => {
    const usable = index.filter((row) => row?.reqId);
    const newest = new Map();
    for (const row of usable) newest.set(row.lineage, Math.max(newest.get(row.lineage) ?? 0, row.version ?? 0));

    const entries = new Map();
    for (const row of usable) {
        if ((row.version ?? 0) !== newest.get(row.lineage)) continue;
        const key = `${row.lineage}\u0000${row.reqId}`;
        const entry = entries.get(key) || { reqId: row.reqId, statement: [], detail: [], upstreamIds: new Set() };
        (row.kind === 'requirement' ? entry.statement : entry.detail).push(row.id);
        for (const id of Array.isArray(row.upstreamIds) ? row.upstreamIds : []) entry.upstreamIds.add(id);
        entries.set(key, entry);
    }
    return [...entries.values()];
};

/**
 * Pick, from a project's link index, the rows named by `ids` and the rows linked to them: what
 * depends on them (downstream) and what they were derived from (upstream), up to `LINK_HOPS` away.
 *
 * @param {Array<{id: string, reqId: string, upstreamIds?: string[], kind?: string, lineage: string, version?: number}>} index
 *   rows in document order
 * @param {string[]} ids
 * @returns {{named: string[], linked: string[]}} chunk ids, nearest first
 */
export function followRequirementLinks(index = [], ids = []) {
    const all = requirementsIn(index);
    const chosen = new Set();
    const take = (list, into) => {
        for (const entry of list) {
            if (chosen.has(entry)) continue;
            chosen.add(entry);
            into.push(entry);
        }
    };
    const named = [];
    for (const id of ids) take(all.filter((entry) => entry.reqId === id), named);

    const linked = [];
    let down = new Set(named.map((entry) => entry.reqId));
    let up = named;
    for (let hop = 0; hop < LINK_HOPS; hop += 1) {
        const dependents = all.filter((entry) => [...entry.upstreamIds].some((id) => down.has(id)));
        const sourceIds = new Set(up.flatMap((entry) => [...entry.upstreamIds]));
        const sources = all.filter((entry) => sourceIds.has(entry.reqId));
        take(dependents, linked);
        take(sources, linked);
        down = new Set(dependents.map((entry) => entry.reqId));
        up = sources;
    }

    const rowsOf = (entry) => (entry.statement.length > 0 ? entry.statement : entry.detail);
    return {
        named: named.flatMap(rowsOf),
        linked: linked.flatMap(rowsOf).slice(0, MAX_LINKED_ROWS)
    };
}
