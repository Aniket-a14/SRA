/**
 * Turns a finalized document into the pieces that get remembered (KnowledgeChunk rows).
 *
 * Works for every format, built-in or custom: requirements come from the same extractor exports
 * and suite chaining use, and whatever it does not claim (rows, prose, diagrams, extra fields) is
 * walked afterwards, so nothing in the document is left out.
 *
 * `poolable` marks the only chunks that may ever enter the public shared pool: requirement and
 * feature statements built from a fixed list of fields. Everything else stays private.
 *
 * Pure: no I/O. Personal data must already be removed from the document that is passed in.
 */
import crypto from 'node:crypto';
import { extractCanonicalRequirements } from '../../contracts/requirements.js';
import { ALL_BUILTIN_FORMAT_SPECS } from '../../formats/index.js';
import { REQUIREMENT_ID_PATTERN } from './requirementLinks.js';

export const MAX_CHUNK_CHARS = 1600;

/** Top-level keys the pipeline writes about a document. They are not part of the document. */
const INTERNAL_KEYS = new Set([
    'formatId', 'formatName', 'formatSpecSnapshot', 'documentCategory', 'promptSettings',
    'qualityAudit', 'benchmarks', 'alignmentResult', 'layer3Status', 'diff', 'missingLogic', 'contradictions'
]);

const ID_RE = new RegExp(`^${REQUIREMENT_ID_PATTERN}$`);
const asArray = (value) => (Array.isArray(value) ? value : []);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const humanize = (key) => String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Every non-empty leaf under `value` as "Label > Label: text" lines. Iterative, so depth is no risk. */
function renderLines(value, label = '', labels = null) {
    const lines = [];
    const stack = [[value, label]];
    while (stack.length > 0) {
        const [node, path] = stack.pop();
        if (node === null || node === undefined || node === '') continue;
        if (Array.isArray(node)) {
            for (let i = node.length - 1; i >= 0; i -= 1) stack.push([node[i], path]);
        } else if (typeof node === 'object') {
            const keys = Object.keys(node);
            for (let i = keys.length - 1; i >= 0; i -= 1) {
                const name = labels?.get(keys[i]) ?? humanize(keys[i]);
                stack.push([node[keys[i]], path ? `${path} > ${name}` : name]);
            }
        } else {
            lines.push(path ? `${path}: ${node}` : String(node));
        }
    }
    return lines;
}

/** A field as readable text, whatever shape it was written in. */
const asText = (value) => (value === null || value === undefined ? '' : typeof value === 'object' ? renderLines(value).join('; ') : String(value));

/** Sections that describe the document rather than hold its content. */
const ABOUT_SECTIONS = new Set(['projectTitle', 'title', 'version', 'revisionHistory']);

/** Whether these chunks are enough to stand in for an earlier version's memory. */
export const replacesEarlierMemory = (chunks) => chunks.some((chunk) => !ABOUT_SECTIONS.has(chunk.metadata?.sectionId));

/**
 * The text of one requirement and the item fields it was written from. Anything the item holds
 * beyond these goes into its detail chunk.
 */
function statementOf(req, item) {
    if (!isObject(item)) return { text: req.text, fields: new Set() };
    const fields = new Set(['id', 'reqId', 'title', 'rationale', 'fitCriterion', 'verificationMethod', 'priority', 'acceptanceCriteria']);
    let { text } = req;
    // The same precedence as `requirementToText`, which produced `req.text`.
    if (item.description) {
        fields.add('description');
        text = asText(item.description);
    } else if (item.action || item.role) {
        for (const key of ['role', 'action', 'benefit']) fields.add(key);
    } else if (item.requirement) {
        fields.add('requirement');
        text = asText(item.requirement);
    } else {
        fields.add('text');
        text = asText(item.text);
    }
    return { text, fields };
}

/** Group lines into pieces of at most `limit` characters; a single longer line is split. */
function splitText(lines, limit) {
    const pieces = [];
    let current = '';
    for (const line of lines) {
        let rest = line;
        while (rest.length > limit) {
            if (current) { pieces.push(current); current = ''; }
            let cut = rest.lastIndexOf(' ', limit);
            if (cut < limit / 2) cut = limit;
            pieces.push(rest.slice(0, cut));
            rest = rest.slice(cut).trimStart();
        }
        if (current && current.length + rest.length + 1 > limit) { pieces.push(current); current = ''; }
        current = current ? `${current}\n${rest}` : rest;
    }
    if (current) pieces.push(current);
    return pieces;
}

/** Requirement IDs this item says it comes from (suite documents record them in source fields). */
function upstreamIdsOf(item) {
    if (!isObject(item)) return [];
    // `upstreamReqIds` / `upstreamReqId` are what the built-in schemas ask for; the rest appear in older
    // and custom documents. Each may be a list or a comma separated string.
    const raw = [item.upstreamReqIds, item.upstreamReqId, item.sourceReqId, item.sourceId, item.sourceIds, item.source, item.tracesTo].flat();
    return [...new Set(raw.flatMap((v) => String(v ?? '').split(/[,;\s]+/)).filter((v) => ID_RE.test(v)))];
}

function partContent({ id, name, section, functionalRequirements }, piece, part) {
    return {
        ...(id ? { id } : {}),
        ...(name ? { name } : {}),
        ...(section ? { section } : {}),
        description: piece,
        ...(functionalRequirements ? { functionalRequirements: functionalRequirements.length > 0 ? [piece] : [] } : {}),
        part
    };
}

export function buildChunks(doc, spec, { analysisId, projectId = null, version = 1, qualityScore = null } = {}) {
    if (!isObject(doc)) return [];

    const sections = asArray(spec?.sections);
    const sectionById = new Map(sections.map((s) => [s.id, s]));
    // A template's own words for its fields; generated ids such as "field_1" say nothing.
    const labelsOf = (section) => new Map([spec?.customAttributes, section?.fields, section?.columns, section?.customAttributes]
        .flatMap(asArray).filter((entry) => entry?.label).map((entry) => [entry.id, entry.label]));
    // A custom template's section titles are the author's own words, so they are not repeated in a
    // header that a pooled chunk carries.
    const builtin = Boolean(ALL_BUILTIN_FORMAT_SPECS[spec?.id]);
    const formatLabel = builtin ? spec.id.toUpperCase() : 'DOC';
    const chunks = [];
    const seen = new Set();
    const counters = new Map();

    const add = ({ type, kind, header, lines, content, tags = [], reqId = null, sectionId = null, upstreamIds = [], poolable = false }) => {
        const pieces = splitText(lines, Math.max(200, MAX_CHUNK_CHARS - header.length - 16));
        pieces.forEach((piece, index) => {
            const part = pieces.length > 1 ? ` (Part ${index + 1}/${pieces.length})` : '';
            const chunkText = `${header}${part}\n${piece}`;
            const hash = crypto.createHash('sha256').update(chunkText).digest('hex');
            if (seen.has(hash)) return;
            seen.add(hash);
            const counterKey = `${sectionId}:${kind}`;
            const chunkIndex = counters.get(counterKey) || 0;
            counters.set(counterKey, chunkIndex + 1);
            chunks.push({
                id: crypto.randomUUID(),
                type,
                // A part carries its own text only. Repeating the whole section in every part grows
                // with the square of its length, and the model would only ever see the start of it.
                content: pieces.length > 1 ? partContent(content, piece, `${index + 1}/${pieces.length}`) : content,
                chunkText,
                chunkIndex,
                hash,
                tags: tags.filter(Boolean).map((t) => String(t).slice(0, 80)),
                projectId,
                sourceAnalysisId: analysisId,
                qualityScore,
                poolable,
                metadata: {
                    kind,
                    formatId: spec?.id || null,
                    version,
                    sectionId,
                    ...(reqId ? { reqId } : {}),
                    ...(upstreamIds.length > 0 ? { upstreamIds } : {})
                }
            });
        });
    };

    const head = (...parts) => `[${formatLabel}] ${parts.filter(Boolean).join(' > ')}`;

    // 1. Requirements, one chunk each. Remember which array slots they came from.
    const claimed = new Map();
    const claim = (container, index) => {
        if (!claimed.has(container)) claimed.set(container, new Set());
        claimed.get(container).add(index);
    };

    for (const req of extractCanonicalRequirements(doc, spec, { withRefs: true })) {
        const { container, index } = req.ref;
        const item = container[index];
        claim(container, index);

        const rootKey = String(req.sectionId).split('.')[0];
        const section = sectionById.get(rootKey);
        const sectionTitle = builtin ? (section?.title || req.sectionTitle) : 'Requirements';
        const groupName = req.groupName && req.groupName !== req.sectionTitle ? req.groupName : '';
        const isNfr = req.category === 'non-functional';
        const itemTitle = isObject(item) ? asText(item.title) : '';
        const upstreamIds = upstreamIdsOf(item);
        const { text, fields } = statementOf(req, item);
        const [rationale, fitCriterion, verificationMethod] = ['rationale', 'fitCriterion', 'verificationMethod']
            .map((key) => (isObject(item) ? asText(item[key]) : ''));
        const acceptanceCriteria = isObject(item) ? [item.acceptanceCriteria ?? []].flat().map(asText).filter(Boolean) : [];
        const priority = (isObject(item) && asText(item.priority)) || req.priority || '';
        const lines = [
            `${req.reqId}${upstreamIds.length ? ` (traces: ${upstreamIds.join(', ')})` : ''}: ${text}`,
            itemTitle && `Title: ${itemTitle}`,
            rationale && `Rationale: ${rationale}`,
            fitCriterion && `Fit criterion: ${fitCriterion}`,
            verificationMethod && `Verification: ${verificationMethod}`,
            ...acceptanceCriteria.map((c) => `Acceptance: ${c}`),
            priority && `Priority: ${priority}`
        ].filter(Boolean);

        add({
            type: isNfr ? `NFR_${String(req.sectionId).split('.').pop().toUpperCase()}` : 'FEATURE',
            kind: 'requirement',
            header: head(sectionTitle, groupName),
            lines,
            // Feature-shaped, because the reuse panel appends this straight into systemFeatures. It is
            // also what the model is shown, so it holds everything the statement does.
            content: {
                id: req.reqId,
                name: groupName || itemTitle || sectionTitle,
                description: text,
                functionalRequirements: [text],
                ...(itemTitle ? { title: itemTitle } : {}),
                ...(rationale ? { rationale } : {}),
                ...(fitCriterion ? { fitCriterion } : {}),
                ...(verificationMethod ? { verificationMethod } : {}),
                ...(acceptanceCriteria.length > 0 ? { acceptanceCriteria } : {}),
                ...(priority ? { priority } : {})
            },
            tags: [req.reqId, groupName],
            reqId: req.reqId,
            sectionId: req.sectionId,
            upstreamIds,
            poolable: true
        });

        if (isObject(item)) {
            const extra = Object.fromEntries(Object.entries(item).filter(([key]) => !fields.has(key)));
            const extraLines = renderLines(extra, '', labelsOf(section));
            if (extraLines.length > 0) {
                add({
                    type: 'DETAIL', kind: 'detail', header: head(sectionTitle, groupName, req.reqId), lines: extraLines,
                    content: { id: req.reqId, ...extra }, tags: [req.reqId], reqId: req.reqId, sectionId: req.sectionId, upstreamIds
                });
            }
        }
    }

    const remaining = (list) => list.filter((_, index) => !claimed.get(list)?.has(index));

    // 2. Everything the extractor did not claim, section by section in the document's own order.
    for (const [key, value] of Object.entries(doc)) {
        // A template may name a section like a pipeline key (a spreadsheet tab called "Benchmarks").
        if ((INTERNAL_KEYS.has(key) && !sectionById.has(key)) || value === null || value === undefined || value === '') continue;
        const section = sectionById.get(key);
        const title = section?.title || humanize(key);

        if (section?.kind === 'feature-list' || (!section && Array.isArray(value) && value.some((g) => Array.isArray(g?.functionalRequirements)))) {
            asArray(value).forEach((group, groupIndex) => {
                // Already written as a requirement (with its own detail chunk) in step 1.
                if (claimed.get(value)?.has(groupIndex)) return;
                if (!isObject(group)) {
                    add({ type: 'PROSE', kind: 'prose', header: head(title), lines: renderLines(group), content: { description: String(group) }, sectionId: key });
                    return;
                }
                const name = asText(group.name || group.title) || title;
                const reqKey = ['functionalRequirements', 'requirements'].find((k) => Array.isArray(group[k]));
                const reqs = asArray(group[reqKey]);
                const description = asText(group.description);
                add({
                    type: 'FEATURE', kind: 'feature', header: head(builtin ? title : 'Requirements', name),
                    lines: [description ? `Feature: ${name}. ${description}` : `Feature: ${name}`],
                    content: { name, description, functionalRequirements: [] },
                    tags: [name], sectionId: key, poolable: true
                });
                // Whatever the feature chunk above does not say: other fields, a second title, and the
                // entries that are not requirements.
                const rest = Object.fromEntries(Object.entries(group).filter(([field, v]) => field !== 'name' && field !== 'description'
                    && field !== reqKey && !(field === 'title' && asText(v) === name)));
                const extraLines = renderLines({ ...rest, ...(reqs.length ? { [reqKey]: remaining(reqs) } : {}) });
                if (extraLines.length > 0) {
                    add({ type: 'DETAIL', kind: 'detail', header: head(title, name), lines: extraLines, content: { name, ...rest }, tags: [name], sectionId: key });
                }
            });
            continue;
        }

        if ((section?.kind === 'table' || section?.kind === 'traceability-matrix') && Array.isArray(value)) {
            const labels = new Map(asArray(section.columns).map((c) => [c.id, c.label || c.id]));
            value.forEach((row) => {
                const cells = isObject(row)
                    ? Object.entries(row).flatMap(([column, cell]) => renderLines(cell, labels.get(column) || humanize(column)))
                    : renderLines(row);
                if (cells.length === 0) return;
                const rowId = isObject(row) ? String(Object.values(row).find((v) => ID_RE.test(String(v))) || '') : '';
                add({
                    type: 'TABLE_ROW', kind: 'row', header: head(title), lines: cells,
                    content: isObject(row) ? row : { description: String(row) },
                    tags: [rowId], reqId: rowId || null, sectionId: key, upstreamIds: upstreamIdsOf(row)
                });
            });
            continue;
        }

        if (section?.kind === 'diagrams') {
            const entries = Array.isArray(value) ? value.map((v, i) => [String(i + 1), v]) : Object.entries(isObject(value) ? value : { diagram: value });
            for (const [name, diagram] of entries) {
                const lines = renderLines(diagram);
                if (lines.length === 0) continue;
                add({ type: 'DIAGRAM', kind: 'diagram', header: head(title, humanize(name)), lines, content: { name, diagram }, sectionId: key });
            }
            continue;
        }

        // Groups, lists, glossaries, personas and plain text.
        const leftovers = Array.isArray(value)
            ? remaining(value)
            : isObject(value)
                ? Object.fromEntries(Object.entries(value).map(([field, v]) => [field, Array.isArray(v) ? remaining(v) : v]))
                : value;
        const lines = renderLines(leftovers, '', labelsOf(section));
        if (lines.length === 0) continue;
        add({ type: 'PROSE', kind: 'prose', header: head(title), lines, content: { section: key, value: leftovers }, sectionId: key });
    }

    return chunks;
}
