// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
/**
 * The one definition of "a specification as a spreadsheet" (@sra/contracts).
 *
 * Every exporter (web, CLI, MCP, suite workbook) builds its rows here and every merge
 * reads them back here, so the two directions cannot drift apart. Two guarantees, both
 * enforced by tests/sheet-roundtrip.test.js across every built-in format:
 *
 *   1. export -> merge of an unchanged file changes nothing;
 *   2. merging the same edited file twice changes nothing the second time.
 *
 * Nothing is dropped silently: a value that cannot be written back is reported in
 * `unapplied` with the reason.
 */
import { deterministicReqId, extractCanonicalRequirements, extractEmbeddedReqId } from './requirements.js';
import { sanitizeSheetName } from './xlsx.js';

export const ROW_KEY_HEADER = 'SRA Row Key';
export const MATRIX_SHEET_NAME = 'Traceability Matrix';

const BASE_FIELDS = [
    { key: 'reqId', header: 'Requirement ID', width: 16, aliases: ['ID', 'Req ID', 'reqId'] },
    { key: 'section', header: 'Section / Feature', width: 28, aliases: ['Section', 'section'] },
    { key: 'description', header: 'Description', width: 52, aliases: ['Requirement Statement', 'Requirement', 'Statement', 'description'] },
    { key: 'rationale', header: 'Rationale', width: 32, aliases: ['rationale'] },
    { key: 'verificationMethod', header: 'Verification Method', width: 20, aliases: ['Verification', 'verificationMethod'], enumValues: ['Inspection', 'Analysis', 'Demonstration', 'Test'] },
    { key: 'fitCriterion', header: 'Fit Criterion', width: 30, aliases: ['fitCriterion'] },
    { key: 'priority', header: 'Priority', width: 14, aliases: ['priority'], enumValues: ['Critical', 'High', 'Medium', 'Low'] },
    { key: 'source', header: 'Source', width: 26, aliases: ['source'] }
];
const EDITABLE_FIELDS = ['description', 'rationale', 'verificationMethod', 'fitCriterion', 'priority', 'source'];

// Headers other tools use. Accepted only when building a new document, never when merging into
// one, where a loose match could overwrite a statement with an unrelated column.
const IMPORT_ALIASES = {
    section: ['Feature', 'Category'],
    description: ['Title', 'Summary', 'Text'],
    rationale: ['Reason', 'Business Justification'],
    verificationMethod: ['Method'],
    fitCriterion: ['Acceptance Criteria'],
    priority: ['Criticality'],
    source: ['Origin']
};

const MATRIX_COLUMNS = [
    { id: 'sourceReqId', label: 'Source Req ID' },
    { id: 'targetReqId', label: 'Target Req ID' },
    { id: 'verificationId', label: 'Verification ID' },
    { id: 'coverageStatus', label: 'Coverage Status', enumValues: ['Covered', 'Partial', 'Pending', 'Suspect'] },
    { id: 'notes', label: 'Notes' }
];

const asArray = (value) => (Array.isArray(value) ? value : []);
const fieldByKey = new Map(BASE_FIELDS.map((f) => [f.key, f]));

const cellText = (value) => {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return value.join('\n');
    return String(value);
};
const normalized = (value) => cellText(value).replace(/\r\n?/g, '\n').trim();

function sameValue(current, incoming) {
    if (typeof current === 'boolean') return String(current) === normalized(incoming).toLowerCase();
    if (typeof current === 'number') return Number(incoming) === current;
    return normalized(current) === normalized(incoming);
}

/** Keep the stored type when a spreadsheet hands a boolean, number or list back as text. */
function coerceLike(current, incoming) {
    if (typeof current === 'boolean') return normalized(incoming).toLowerCase() === 'true';
    if (typeof current === 'number' && Number.isFinite(Number(incoming))) return Number(incoming);
    if (Array.isArray(current)) return normalized(incoming).split('\n').map((s) => s.trim()).filter(Boolean);
    return incoming;
}

function stripReqPrefix(text) {
    const value = normalized(text);
    const id = extractEmbeddedReqId(value);
    if (!id) return value;
    return value.slice(value.indexOf(id) + id.length).replace(/^\]?\s*[:-]?\s*/, '');
}

/** Prefix a plain-string requirement with its ID, when the extractor would read it back. */
function withReqPrefix(reqId, text) {
    if (extractEmbeddedReqId(text)) return text;
    return extractEmbeddedReqId(`${reqId}: x`) === reqId ? `${reqId}: ${text}` : text;
}

export function collectCustomAttributes(spec) {
    const byId = new Map();
    for (const attr of asArray(spec?.customAttributes)) {
        if (attr?.id) byId.set(attr.id, attr);
    }
    for (const section of asArray(spec?.sections)) {
        for (const attr of asArray(section.customAttributes)) {
            if (attr?.id) byId.set(attr.id, attr);
        }
    }
    return [...byId.values()].filter((attr) => !fieldByKey.has(attr.id));
}

/** Whether `reqId` is numbered under `prefix`: URS-SE-01, URS-SE_01 and URS-SE01 are under URS-SE. */
export function idHasPrefix(reqId, prefix) {
    const joined = (value) => String(value || '').toUpperCase().replace(/[_.]/g, '-');
    const id = joined(reqId).replace(/^SRA-/, '');
    const start = joined(prefix);
    return Boolean(start) && id.startsWith(start) && /^-|^\d/.test(id.slice(start.length));
}

/** The requirement section with the longest ID prefix that `reqId` carries. */
function targetForId(targets, reqId) {
    if (!reqId) return null;
    return targets
        .filter((t) => idHasPrefix(reqId, t.section.idPrefix))
        .sort((a, b) => b.section.idPrefix.length - a.section.idPrefix.length)[0] || null;
}

const isTableSection = (section) => section.kind === 'table' || section.kind === 'traceability-matrix';

function columnsOf(section, rows) {
    if (section.kind === 'traceability-matrix') return MATRIX_COLUMNS;
    if (asArray(section.columns).length > 0) {
        return section.columns.map((c) => ({ ...c, label: c.label || c.id }));
    }
    return Object.keys(rows.find((r) => r && typeof r === 'object') || {})
        .filter((key) => !['id', 'sortKey', 'deleted'].includes(key))
        .map((key) => ({ id: key, label: key }));
}

/** Columns whose values identify a row: the first one, plus the second if the first repeats. */
function keyColumnIds(section, columns, rows) {
    if (section.kind === 'traceability-matrix') return ['sourceReqId', 'targetReqId'];
    const first = columns[0]?.id;
    const values = rows.map((r) => normalized(r?.[first])).filter(Boolean);
    return new Set(values).size === values.length ? [first] : [first, columns[1]?.id].filter(Boolean);
}

const rowKeyFrom = (ids, values) => ids.map((id) => normalized(values?.[id])).filter(Boolean).join(' | ');

function tableViews(doc, spec) {
    return asArray(spec?.sections).filter(isTableSection).map((section) => {
        const rows = asArray(doc?.[section.id]);
        const columns = columnsOf(section, rows);
        const keyIds = keyColumnIds(section, columns, rows);
        const byKey = new Map();
        rows.forEach((row, index) => {
            if (!row || typeof row !== 'object') return;
            const base = rowKeyFrom(keyIds, row) || `row-${index + 1}`;
            let key = base;
            for (let n = 2; byKey.has(key); n += 1) key = `${base} #${n}`;
            byKey.set(key, row);
        });
        return { section, columns, keyIds, byKey };
    });
}

function requirementEntries(doc, spec) {
    const attrs = collectCustomAttributes(spec);
    return extractCanonicalRequirements(doc, spec, { withRefs: true }).map((req) => {
        const { container, index } = req.ref;
        const item = container[index];
        const object = item && typeof item === 'object' ? item : {};
        const values = {
            reqId: req.reqId,
            section: req.groupName && req.groupName !== req.sectionTitle ? `${req.sectionTitle} / ${req.groupName}` : req.sectionTitle,
            description: req.text,
            rationale: req.rationale || '',
            verificationMethod: req.verificationMethod || '',
            fitCriterion: req.fitCriterion || '',
            priority: object.priority || req.priority || '',
            source: object.source || ''
        };
        for (const attr of attrs) {
            values[`attr:${attr.id}`] = object.customAttributes?.[attr.id] ?? object[attr.id] ?? '';
        }
        return { reqId: req.reqId, sectionId: req.sectionId, container, index, values };
    });
}

function baseColumns(spec) {
    const priority = asArray(spec?.customAttributes).find((a) => a.id === 'priority');
    return [
        ...BASE_FIELDS.map(({ key, header, width, enumValues }) => ({
            key,
            header,
            width,
            ...(key === 'priority' && priority?.enumValues?.length
                ? { enumValues: priority.enumValues }
                : enumValues ? { enumValues } : {})
        })),
        ...collectCustomAttributes(spec).map((a) => ({
            key: `attr:${a.id}`,
            header: a.label || a.id,
            width: 22,
            ...(a.type === 'enum' && a.enumValues?.length ? { enumValues: a.enumValues } : {})
        }))
    ];
}

function normalizeTracesToMap(tracesTo) {
    if (!tracesTo) return null;
    const map = new Map();
    const push = (downId, upId) => {
        const down = normalized(downId);
        const up = normalized(upId);
        if (!down || !up) return;
        let list = map.get(down);
        if (!list) {
            list = [];
            map.set(down, list);
        }
        if (!list.includes(up)) list.push(up);
    };

    if (Array.isArray(tracesTo)) {
        for (const item of tracesTo) {
            if (!item || typeof item !== 'object') continue;
            push(item.downstreamReqId ?? item.targetReqId, item.upstreamReqId ?? item.sourceReqId);
        }
    } else if (tracesTo instanceof Map) {
        for (const [k, v] of tracesTo.entries()) {
            const items = Array.isArray(v) ? v : String(v ?? '').split(',');
            for (const u of items) push(k, u);
        }
    } else if (typeof tracesTo === 'object') {
        for (const [k, v] of Object.entries(tracesTo)) {
            const items = Array.isArray(v) ? v : String(v ?? '').split(',');
            for (const u of items) push(k, u);
        }
    }
    return map.size > 0 ? map : null;
}

function appendTracesToColumn(columns, rows, tracesMap) {
    if (!tracesMap || rows.length === 0) return { columns, rows };
    const nextColumns = columns.some((c) => c.key === 'tracesTo')
        ? columns
        : [...columns, { key: 'tracesTo', header: 'Traces to', width: 26 }];
    const nextRows = rows.map((row) => ({
        ...row,
        tracesTo: (tracesMap.get(normalized(row.reqId)) || []).join(', ')
    }));
    return { columns: nextColumns, rows: nextRows };
}

/**
 * Flat sheet for CSV/TSV, or the XLSX "Requirements" tab (`includeTables: false`).
 * @returns {{ columns: object[], rows: object[] }}
 */
export function buildRequirementSheet(doc, spec, { includeTables = true, tracesTo = null } = {}) {
    const tracesMap = normalizeTracesToMap(tracesTo);
    const entries = requirementEntries(doc, spec);
    const rows = entries.map((e) => ({ ...e.values }));
    let columns = baseColumns(spec);
    if (!includeTables) return appendTracesToColumn(columns, rows, tracesMap);

    const views = tableViews(doc, spec).filter((v) => v.byKey.size > 0);
    if (views.length === 0) return appendTracesToColumn(columns, rows, tracesMap);
    // A table-only document (IQ, OQ, PQ, RTM) has no use for empty requirement columns.
    if (entries.length === 0) columns = columns.filter((c) => c.key === 'reqId' || c.key === 'section');

    const keyByHeader = new Map(columns.map((c) => [c.header.toLowerCase(), c.key]));
    for (const view of views) {
        for (const column of view.columns) {
            if (keyByHeader.has(column.label.toLowerCase())) continue;
            const key = `col:${column.label}`;
            keyByHeader.set(column.label.toLowerCase(), key);
            columns.push({ key, header: column.label, width: 24 });
        }
        for (const [rowKey, row] of view.byKey) {
            const out = { reqId: rowKey, section: view.section.title };
            for (const column of view.columns) {
                out[keyByHeader.get(column.label.toLowerCase())] = cellText(row[column.id]);
            }
            rows.push(out);
        }
    }
    return appendTracesToColumn(columns, rows, tracesMap);
}

/** XLSX tabs: "Requirements", one per `table` section, and one combined matrix tab. */
export function buildSpecSheets(doc, spec, { tracesTo = null } = {}) {
    const tracesMap = normalizeTracesToMap(tracesTo);
    const sheets = [{ name: 'Requirements', ...buildRequirementSheet(doc, spec, { includeTables: false, tracesTo: tracesMap }) }];
    const keyColumn = { key: '__rowKey', header: ROW_KEY_HEADER, width: 20, preserveRaw: true };
    const matrixRows = [];
    for (const view of tableViews(doc, spec)) {
        const hasTableTraces = Boolean(tracesMap && view.section.kind !== 'traceability-matrix' && [...view.byKey.keys()].some((k) => tracesMap.has(normalized(k))));
        const rows = [...view.byKey].map(([rowKey, row]) => {
            const out = { __rowKey: rowKey };
            for (const column of view.columns) out[column.id] = cellText(row[column.id]);
            if (hasTableTraces) out.tracesTo = (tracesMap.get(normalized(rowKey)) || []).join(', ');
            return out;
        });
        if (view.section.kind === 'traceability-matrix') {
            matrixRows.push(...rows.map((r) => ({ ...r, __rowKey: `${view.section.id}:${r.__rowKey}` })));
            continue;
        }
        sheets.push({
            name: view.section.title,
            columns: [
                ...view.columns.map((c) => ({
                    key: c.id,
                    header: c.label,
                    width: Number.isFinite(Number(c.widthWeight)) ? Math.max(14, Math.min(48, Number(c.widthWeight) * 14)) : 26,
                    ...(c.type === 'enum' && c.enumValues?.length ? { enumValues: c.enumValues } : {})
                })),
                ...(hasTableTraces ? [{ key: 'tracesTo', header: 'Traces to', width: 26 }] : []),
                keyColumn
            ],
            rows
        });
    }
    if (matrixRows.length > 0) {
        sheets.push({
            name: MATRIX_SHEET_NAME,
            columns: [...MATRIX_COLUMNS.map((c) => ({ key: c.id, header: c.label, width: 20, ...(c.enumValues ? { enumValues: c.enumValues } : {}) })), keyColumn],
            rows: matrixRows
        });
    }
    return sheets;
}

/** Arguments for `serializeReqIf`: requirements and table rows as objects, matrix rows also as relations. */
export function buildReqIfPayload(doc, spec) {
    const attrs = collectCustomAttributes(spec);
    const attributeKeys = new Set(attrs.map((a) => a.label || a.id));
    const requirements = requirementEntries(doc, spec).map(({ values }) => ({
        reqId: values.reqId,
        sectionTitle: values.section,
        description: values.description,
        rationale: values.rationale,
        verificationMethod: values.verificationMethod,
        fitCriterion: values.fitCriterion,
        priority: values.priority,
        source: values.source,
        customAttributes: Object.fromEntries(attrs.map((a) => [a.label || a.id, cellText(values[`attr:${a.id}`])]))
    }));
    const relations = [];
    for (const view of tableViews(doc, spec)) {
        for (const column of view.columns) attributeKeys.add(column.label);
        // A column called "Description" must round-trip as itself, not as the row summary.
        const own = view.columns.find((c) => c.label.toLowerCase() === 'description');
        for (const [rowKey, row] of view.byKey) {
            requirements.push({
                reqId: rowKey,
                sectionTitle: view.section.title,
                description: own
                    ? cellText(row[own.id])
                    : view.columns.filter((c) => normalized(row[c.id])).map((c) => `${c.label}: ${cellText(row[c.id])}`).join('; '),
                customAttributes: Object.fromEntries(view.columns.map((c) => [c.label, cellText(row[c.id])]))
            });
            if (view.section.kind === 'traceability-matrix' && row.sourceReqId && row.targetReqId) {
                relations.push({
                    sourceReqId: String(row.sourceReqId),
                    targetReqId: String(row.targetReqId),
                    coverageStatus: row.coverageStatus ? String(row.coverageStatus) : undefined
                });
            }
        }
    }
    return { requirements, relations, customAttributeKeys: [...attributeKeys] };
}

/** Turn `parseReqIf` output into header-keyed records that `mergeSheetRecords` accepts. */
export function reqIfToRecords(parsed) {
    return asArray(parsed?.requirements).map((req) => {
        const extra = Object.fromEntries(
            Object.entries(req.attributes || {}).filter(([key]) => !key.startsWith('ReqIF.') && !['VerificationMethod', 'FitCriterion'].includes(key))
        );
        return {
            ...extra,
            'Requirement ID': req.reqId || '',
            'Section / Feature': req.sectionTitle || '',
            Description: req.description || '',
            Rationale: req.rationale || '',
            'Verification Method': req.verificationMethod || '',
            'Fit Criterion': req.fitCriterion || '',
            Priority: req.priority || '',
            Source: req.source || ''
        };
    });
}

function picker(record) {
    const byHeader = new Map(Object.entries(record || {}).map(([k, v]) => [k.trim().toLowerCase(), v]));
    return (...headers) => {
        for (const header of headers) {
            const value = byHeader.get(String(header).toLowerCase());
            if (normalized(value) !== '') return normalized(value);
        }
        return '';
    };
}

/** Lists in the document that can receive a new requirement. */
function requirementTargets(spec) {
    const targets = [];
    for (const section of asArray(spec?.sections)) {
        if (section.appendix) continue;
        const nfr = /nonFunctional|systemAttributes/i.test(section.id);
        if (['requirement-group', 'shell-list', 'user-stories', 'feature-list'].includes(section.kind) || (section.kind === 'list' && nfr)) {
            targets.push({ title: section.title, kind: section.kind, section, field: null });
        } else if (section.kind === 'group') {
            for (const field of asArray(section.fields)) {
                if (nfr || field.kind === 'shell-list') {
                    targets.push({ title: field.label || field.id, kind: field.kind, section, field });
                }
            }
        }
    }
    return targets;
}

function parseUserStory(text) {
    const match = /^As an? (.+?), I want (.+?)(?:, so that (.+?))?\.?$/s.exec(text);
    return match ? { role: match[1], action: match[2], benefit: match[3] || '' } : null;
}

/** Write one field onto a stored requirement. Returns a reason string when it cannot. */
function writeField(entry, field, value) {
    const item = entry.container[entry.index];
    if (typeof item === 'string') {
        if (field !== 'description') return 'this requirement is plain text, so only its statement can change';
        entry.container[entry.index] = withReqPrefix(entry.reqId, value);
        return null;
    }
    if (field === 'description') {
        if (item.description !== undefined) item.description = value;
        else if (item.action || item.role) {
            const story = parseUserStory(value);
            if (!story) return 'a user story must read "As a ..., I want ..., so that ..."';
            Object.assign(item, story);
        } else if (item.requirement !== undefined) item.requirement = value;
        else item.text = value;
        // Without a stored ID the identity is a hash of the text, which just changed.
        if (!item.id && !item.reqId) item.id = entry.reqId;
    } else if (field.startsWith('attr:')) {
        const id = field.slice(5);
        if (item[id] !== undefined) item[id] = coerceLike(item[id], value);
        else item.customAttributes = { ...item.customAttributes, [id]: coerceLike(item.customAttributes?.[id], value) };
    } else {
        item[field] = value;
    }
    return null;
}

/** True when the requirement carries its own ID rather than one derived from its text. */
function hasStoredId(entry) {
    const item = entry.container[entry.index];
    if (typeof item === 'string') return Boolean(extractEmbeddedReqId(item));
    return Boolean(item?.id || item?.reqId);
}

/**
 * Merge spreadsheet records into a document without mutating the input.
 *
 * @param {object} doc
 * @param {object} spec
 * @param {{ rows?: object[], tables?: Array<{ name: string, records: object[] }>, append?: boolean }} input
 *   `rows` are the flat/Requirements records; `tables` are the other XLSX tabs.
 *   `append` builds a new document from a file: every row is kept, nothing is matched or
 *   de-duplicated, and common headers from other tools are accepted.
 * @returns {{ doc: object, added: object[], modified: object[], unapplied: object[] }}
 * @throws {Error} statusCode 400 when no row has a column this document understands.
 */
export function mergeSheetRecords(doc, spec, { rows = [], tables = [], append = false } = {}) {
    const out = structuredClone(doc || {});
    const added = [];
    const modified = [];
    const unapplied = [];
    let recognised = 0;

    const attrs = collectCustomAttributes(spec);
    const entries = requirementEntries(out, spec);
    const byId = new Map(entries.map((e) => [e.reqId, e]));
    const byText = new Map(entries.map((e) => [stripReqPrefix(e.values.description), e]));
    const views = tableViews(out, spec);
    const targets = requirementTargets(spec);
    const aliasesFor = (key) => [...(fieldByKey.get(key)?.aliases || []), ...(append ? IMPORT_ALIASES[key] || [] : [])];
    const sectionOf = (pick) => pick('Section / Feature', ...aliasesFor('section'));

    const incomingFields = (pick) => {
        const fields = {};
        for (const key of EDITABLE_FIELDS) {
            const value = pick(fieldByKey.get(key).header, ...aliasesFor(key));
            if (value) fields[key] = value;
        }
        for (const attr of attrs) {
            const value = pick(attr.label || attr.id, attr.id);
            if (value) fields[`attr:${attr.id}`] = value;
        }
        return fields;
    };

    const addRequirement = (pick, reqId, fields) => {
        const label = sectionOf(pick);
        const [head, ...rest] = label.split(' / ');
        const matches = (title) => (t) => t.title.toLowerCase() === title.toLowerCase();
        const named = targets.find(matches(label)) || targets.find(matches(head));
        // A label naming no section is the name of a feature group inside one.
        const groupName = named ? rest.join(' / ') : label;
        // A company's template can give each section its own ID prefix, such as URS-SE and URS-UI.
        const prefixed = named ? null : targetForId(targets, reqId);
        const target = named
            || prefixed
            || targets.find((t) => t.kind === 'requirement-group')
            || targets.find((t) => t.kind === 'feature-list')
            || targets[0];
        if (!target) {
            unapplied.push({ reqId, field: 'description', reason: 'this document has no requirement section to add to' });
            return;
        }

        const { section, field } = target;
        const newId = reqId || deterministicReqId(spec.idPrefix || 'REQ', fields.description, section.id);
        let list;
        let siblings;
        if (target.kind === 'feature-list') {
            if (!Array.isArray(out[section.id])) out[section.id] = [];
            const features = out[section.id];
            let feature = groupName
                ? features.find((f) => (f?.name || f?.title) === groupName)
                : features[features.length - 1];
            if (!feature) {
                feature = { name: groupName || 'Added Requirements', description: 'Merged via spreadsheet import', stimulusResponseSequences: [], functionalRequirements: [] };
                features.push(feature);
            }
            if (!Array.isArray(feature.functionalRequirements)) feature.functionalRequirements = [];
            list = feature.functionalRequirements;
            siblings = features.flatMap((f) => asArray(f?.functionalRequirements));
        } else if (field) {
            out[section.id] = { ...out[section.id] };
            if (!Array.isArray(out[section.id][field.id])) out[section.id][field.id] = [];
            list = out[section.id][field.id];
            siblings = list;
        } else {
            if (!Array.isArray(out[section.id])) out[section.id] = [];
            list = out[section.id];
            siblings = list;
        }

        const asString = siblings.length > 0
            ? siblings.some((s) => typeof s === 'string')
            : target.kind === 'list' || (target.kind === 'feature-list' && Boolean(spec.legacyPipeline));
        let item;
        if (asString) {
            item = withReqPrefix(newId, fields.description);
            for (const key of Object.keys(fields)) {
                if (key !== 'description') unapplied.push({ reqId: newId, field: key, reason: 'this section stores plain text only' });
            }
        } else {
            item = { id: newId };
            const entry = { reqId: newId, container: [item], index: 0 };
            for (const [key, value] of Object.entries(fields)) {
                const story = key === 'description' && target.kind === 'user-stories' ? parseUserStory(value) : null;
                if (story) Object.assign(item, story);
                else if (key === 'description') item.description = value;
                else writeField(entry, key, value);
            }
        }
        list.push(item);
        const entry = { reqId: newId, sectionId: section.id, container: list, index: list.length - 1, values: { ...fields, reqId: newId } };
        byId.set(newId, entry);
        byText.set(stripReqPrefix(fields.description), entry);
        added.push({ reqId: newId, sectionId: section.id, description: fields.description });
    };

    const mergeRequirement = (record) => {
        const pick = picker(record);
        const reqId = pick('Requirement ID', ...fieldByKey.get('reqId').aliases);
        const fields = incomingFields(pick);
        if (!reqId && !fields.description) return;
        recognised += 1;

        let entry = null;
        if (!append) {
            entry = reqId ? byId.get(reqId) : null;
            if (!entry && fields.description) {
                // Same words under a different ID is a different requirement.
                const sameText = byText.get(stripReqPrefix(fields.description));
                if (sameText && (!reqId || !hasStoredId(sameText))) entry = sameText;
            }
        }
        if (!entry) {
            if (fields.description) addRequirement(pick, reqId, fields);
            else unapplied.push({ reqId, field: 'description', reason: 'unknown ID and no description' });
            return;
        }
        for (const [field, value] of Object.entries(fields)) {
            const current = entry.values[field];
            const unchanged = field === 'description'
                ? stripReqPrefix(current) === stripReqPrefix(value)
                : sameValue(current, value);
            if (unchanged) continue;
            const reason = writeField(entry, field, value);
            if (reason) unapplied.push({ reqId: entry.reqId, field, reason });
            else {
                modified.push({ reqId: entry.reqId, sectionId: entry.sectionId, field, before: cellText(current), after: value });
                entry.values[field] = value;
            }
        }
    };

    const mergeTableRow = (view, record, explicitKey) => {
        const pick = picker(record);
        const incoming = {};
        for (const column of view.columns) {
            const value = pick(column.label, column.id);
            if (value) incoming[column.id] = value;
        }
        const key = explicitKey || rowKeyFrom(view.keyIds, incoming);
        if (!key && Object.keys(incoming).length === 0) return;
        recognised += 1;

        const row = append ? null : view.byKey.get(key);
        if (row) {
            for (const [id, value] of Object.entries(incoming)) {
                if (sameValue(row[id], value)) continue;
                modified.push({ reqId: key, sectionId: view.section.id, field: id, before: cellText(row[id]), after: value });
                row[id] = coerceLike(row[id], value);
            }
            return;
        }
        if (Object.keys(incoming).length === 0) return;
        // A row added by an earlier merge of this same file has a different derived key.
        const duplicate = !append && [...view.byKey.values()].some((r) => Object.entries(incoming).every(([id, v]) => sameValue(r[id], v)));
        if (duplicate) return;

        const created = Object.fromEntries(view.columns.map((c) => [c.id, incoming[c.id] ?? '']));
        const firstId = view.columns[0]?.id;
        if (firstId && !created[firstId] && explicitKey) created[firstId] = explicitKey;
        if (!Array.isArray(out[view.section.id])) out[view.section.id] = [];
        out[view.section.id].push(created);
        const createdKey = key && !view.byKey.has(key) ? key : `row-${out[view.section.id].length}`;
        view.byKey.set(createdKey, created);
        added.push({ reqId: createdKey, sectionId: view.section.id, description: Object.values(incoming).join('; ') });
    };

    const viewForLabel = (label) => views.find((v) => [v.section.title, v.section.id].some((t) => t.toLowerCase() === label.toLowerCase()));

    // A third-party sheet imported into a table-only format (IQ, OQ, ...) names no section.
    const onlyTable = append && targets.length === 0 ? views.find((v) => v.section.kind === 'table') : null;
    for (const record of rows) {
        const pick = picker(record);
        const view = viewForLabel(sectionOf(pick)) || onlyTable;
        if (view) mergeTableRow(view, record, pick(ROW_KEY_HEADER, 'Requirement ID'));
        else mergeRequirement(record);
    }

    // Tab names are cut to 31 characters and numbered when they collide, in workbook order.
    const used = new Set(['document control', 'requirements']);
    const sheetNames = views.filter((v) => v.section.kind === 'table').map((v) => ({
        view: v,
        exported: sanitizeSheetName(v.section.title, used).toLowerCase(),
        plain: sanitizeSheetName(v.section.title, new Set()).toLowerCase(),
        raw: String(v.section.title || '').slice(0, 31).toLowerCase()
    }));
    const matrixViews = views.filter((v) => v.section.kind === 'traceability-matrix');
    for (const table of tables) {
        const name = String(table.name || '').toLowerCase();
        const sanitizedIncoming = sanitizeSheetName(table.name || '', new Set()).toLowerCase();
        for (const record of asArray(table.records)) {
            const rowKey = picker(record)(ROW_KEY_HEADER);
            if (name === MATRIX_SHEET_NAME.toLowerCase()) {
                const owner = matrixViews.find((v) => rowKey.startsWith(`${v.section.id}:`));
                if (owner) mergeTableRow(owner, record, rowKey.slice(owner.section.id.length + 1));
                else if (matrixViews[0]) mergeTableRow(matrixViews[0], record, rowKey);
                continue;
            }
            const match = sheetNames.find((s) => s.exported === name)
                || sheetNames.find((s) => s.plain === sanitizedIncoming)
                || sheetNames.find((s) => s.raw === name);
            if (match) mergeTableRow(match.view, record, rowKey);
        }
    }

    const hasInput = rows.length > 0 || tables.some((t) => asArray(t.records).length > 0);
    if (hasInput && recognised === 0) {
        const error = new Error('No row in this file has a column the document understands (expected "Requirement ID" and "Description", or a table section\'s column headers).');
        error.statusCode = 400;
        throw error;
    }

    return { doc: out, added, modified, unapplied };
}
