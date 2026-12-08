// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
import * as Y from 'yjs';
import { DEFAULT_FORMAT_ID, getFormatSpec, resolveFormatId } from '../formats/index.js';

export const COLLAB_CONTRACT_VERSION = 2;

export const PROJECT_ROLES = Object.freeze(['OWNER', 'EDITOR', 'VIEWER']);

export const ROLE_RANK = Object.freeze({
    VIEWER: 1,
    EDITOR: 2,
    OWNER: 3
});

export const hasMinimumRole = (heldRole, requiredRole = 'VIEWER') =>
    (ROLE_RANK[heldRole] || 0) >= (ROLE_RANK[requiredRole] || Number.MAX_SAFE_INTEGER);

export const COLLAB_LIMITS = Object.freeze({
    MAX_UPDATE_BYTES: 262_144,
    MAX_DOC_STATE_BYTES: 2 * 1024 * 1024,
    MAX_PROSE_CHARS: 100_000,
    MAX_COLLECTION_ITEMS: 500,
    PRESENCE_TTL_SEC: 75,
    STREAM_ROTATE_MIN_MS: 220_000,
    STREAM_ROTATE_MAX_MS: 250_000
});

const ALLOWED_YDOC_ROOTS = new Set(['srs', 'meta']);
const LOCAL_ORIGIN = 'sra:local';

export function uint8ToBase64(bytes) {
    if (!(bytes instanceof Uint8Array)) {
        throw new TypeError('Expected Uint8Array for base64 encoding');
    }
    if (typeof Buffer !== 'undefined') {
        return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    }
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

export function base64ToUint8(encoded) {
    if (typeof encoded !== 'string' || encoded.length === 0) {
        throw Object.assign(new Error('Expected non-empty base64 string'), { statusCode: 400 });
    }
    const clean = encoded.trim();
    if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
        throw Object.assign(new Error('Malformed base64 collaborative payload'), { statusCode: 400 });
    }
    if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    const binary = atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        out[i] = binary.charCodeAt(i);
    }
    return out;
}

const makeRecordId = (prefix = 'item', fallbackIndex = 0) => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
        return `${prefix}-${globalThis.crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now().toString(36)}-${fallbackIndex}-${Math.random().toString(36).slice(2, 8)}`;
};

export const formatSortKey = (index) => String((index + 1) * 1000).padStart(10, '0');

export function sortKeyBetween(prevKey = '', nextKey = '') {
    if (!prevKey && !nextKey) return formatSortKey(0);
    if (!prevKey) {
        const nextNum = Number(nextKey);
        if (Number.isFinite(nextNum) && nextNum > 2) return String(Math.floor(nextNum / 2)).padStart(10, '0');
        return `0000000000.${Date.now().toString(36)}`;
    }
    if (!nextKey) {
        const prevNum = Number(prevKey);
        if (Number.isFinite(prevNum)) return String(Math.floor(prevNum) + 1000).padStart(10, '0');
        return `${prevKey}m`;
    }
    const a = Number(prevKey);
    const b = Number(nextKey);
    if (Number.isFinite(a) && Number.isFinite(b) && b - a > 1) {
        return String(Math.floor((a + b) / 2)).padStart(10, '0');
    }
    return `${prevKey}|${Math.random().toString(36).slice(2, 6)}`;
}

const coercePlainString = (v) => {
    if (typeof v === 'string') return v;
    if (v == null) return '';
    if (typeof v === 'object' && 'content' in v) return String(v.content || '');
    return String(v);
};

function ensureYText(parentMap, key, initialValue = '') {
    const existing = parentMap.get(key);
    if (existing instanceof Y.Text) return existing;
    const text = new Y.Text(coercePlainString(initialValue));
    parentMap.set(key, text);
    return text;
}

function readYText(parentMap, key, fallback = '') {
    const val = parentMap?.get(key);
    if (val instanceof Y.Text) return val.toString();
    if (typeof val === 'string') return val;
    return fallback;
}

/**
 * Compute minimal single-range diff `(index, deleteCount, insertText)` between two strings
 * so controlled React inputs preserve concurrent remote edits seamlessly inside a Y.Text.
 */
export function computeMinimalTextDelta(oldText, newText) {
    const prev = String(oldText ?? '');
    const next = String(newText ?? '');
    if (prev === next) return null;

    let start = 0;
    const minLen = Math.min(prev.length, next.length);
    while (start < minLen && prev[start] === next[start]) start++;

    let prevEnd = prev.length;
    let nextEnd = next.length;
    while (prevEnd > start && nextEnd > start && prev[prevEnd - 1] === next[nextEnd - 1]) {
        prevEnd--;
        nextEnd--;
    }

    return {
        index: start,
        deleteCount: prevEnd - start,
        insertText: next.slice(start, nextEnd)
    };
}

export function applyTextDiffToYText(doc, yText, nextValue, origin = LOCAL_ORIGIN) {
    if (!(yText instanceof Y.Text)) return false;
    const next = String(nextValue ?? '').slice(0, COLLAB_LIMITS.MAX_PROSE_CHARS);
    const delta = computeMinimalTextDelta(yText.toString(), next);
    if (!delta) return false;
    doc.transact(() => {
        if (delta.deleteCount > 0) yText.delete(delta.index, delta.deleteCount);
        if (delta.insertText.length > 0) yText.insert(delta.index, delta.insertText);
    }, origin);
    return true;
}

export function sortCollectionEntries(collectionMap) {
    if (!(collectionMap instanceof Y.Map)) return [];
    const entries = [];
    collectionMap.forEach((rec, id) => {
        if (!(rec instanceof Y.Map)) return;
        if (rec.get('deleted') === true) return;
        entries.push({
            id,
            sortKey: String(rec.get('sortKey') || formatSortKey(0)),
            record: rec
        });
    });
    entries.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
    return entries;
}

function hydrateStringList(parentMap, key, arr, prefix = 'li') {
    let listMap = parentMap.get(key);
    if (!(listMap instanceof Y.Map)) {
        listMap = new Y.Map();
        parentMap.set(key, listMap);
    }
    if (listMap.size > 0 || !Array.isArray(arr)) return listMap;

    arr.slice(0, COLLAB_LIMITS.MAX_COLLECTION_ITEMS).forEach((item, idx) => {
        const id = `${prefix}-${idx + 1}`;
        const rec = new Y.Map();
        listMap.set(id, rec);
        rec.set('id', id);
        rec.set('sortKey', formatSortKey(idx));
        rec.set('deleted', false);
        rec.set('text', new Y.Text(coercePlainString(item)));
    });
    return listMap;
}

function decodeStringList(collectionMap) {
    return sortCollectionEntries(collectionMap).map(({ record }) => readYText(record, 'text', ''));
}

function hydrateRequirementList(parentMap, key, items, prefix = 'req') {
    let reqMap = parentMap.get(key);
    if (!(reqMap instanceof Y.Map)) {
        reqMap = new Y.Map();
        parentMap.set(key, reqMap);
    }
    if (reqMap.size > 0 || !Array.isArray(items)) return reqMap;

    items.slice(0, COLLAB_LIMITS.MAX_COLLECTION_ITEMS).forEach((item, idx) => {
        const id = `${prefix}-${idx + 1}`;
        const rec = new Y.Map();
        reqMap.set(id, rec);
        rec.set('id', id);
        rec.set('sortKey', formatSortKey(idx));
        rec.set('deleted', false);
        if (typeof item === 'string') {
            rec.set('shape', 'string');
            rec.set('description', new Y.Text(item));
        } else if (item && typeof item === 'object') {
            rec.set('shape', 'object');
            rec.set('reqId', new Y.Text(coercePlainString(item.id)));
            rec.set('description', new Y.Text(coercePlainString(item.description)));
            rec.set('rationale', new Y.Text(coercePlainString(item.rationale)));
            rec.set('fitCriterion', new Y.Text(coercePlainString(item.fitCriterion)));
            rec.set('verificationMethod', new Y.Text(coercePlainString(item.verificationMethod)));
            rec.set('source', new Y.Text(coercePlainString(item.source)));
            if (item.metadata !== undefined) rec.set('metadataJson', JSON.stringify(item.metadata));
            const extraAttrs = {};
            const reservedKeys = new Set(['id', 'description', 'rationale', 'fitCriterion', 'verificationMethod', 'source', 'metadata']);
            for (const [k, v] of Object.entries(item)) {
                if (!reservedKeys.has(k) && v !== undefined) extraAttrs[k] = v;
            }
            if (Object.keys(extraAttrs).length > 0) {
                rec.set('customAttrsJson', JSON.stringify(extraAttrs));
            }
        } else {
            rec.set('shape', 'string');
            rec.set('description', new Y.Text(String(item || '')));
        }
    });
    return reqMap;
}

function decodeRequirementList(collectionMap) {
    return sortCollectionEntries(collectionMap).map(({ record }) => {
        const shape = record.get('shape');
        const desc = readYText(record, 'description', '');
        if (shape === 'string') return desc;
        const out = { description: desc };
        const reqId = readYText(record, 'reqId', '');
        const rationale = readYText(record, 'rationale', '');
        const fitCriterion = readYText(record, 'fitCriterion', '');
        const verificationMethod = readYText(record, 'verificationMethod', '');
        const source = readYText(record, 'source', '');
        if (reqId) out.id = reqId;
        if (rationale) out.rationale = rationale;
        if (fitCriterion) out.fitCriterion = fitCriterion;
        if (verificationMethod) out.verificationMethod = verificationMethod;
        if (source) out.source = source;
        const metaRaw = record.get('metadataJson');
        if (typeof metaRaw === 'string' && metaRaw) {
            try { out.metadata = JSON.parse(metaRaw); } catch { /* ignore malformed cached meta */ }
        }
        const customRaw = record.get('customAttrsJson');
        if (typeof customRaw === 'string' && customRaw) {
            try {
                const parsed = JSON.parse(customRaw);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    Object.assign(out, parsed);
                }
            } catch { /* ignore malformed custom attributes */ }
        }
        if (out.priority === undefined) {
            const legacyPriority = readYText(record, 'priority', '');
            if (legacyPriority) out.priority = legacyPriority;
        }
        return out;
    });
}

function hydrateFeatureList(srsMap, sectionId, features) {
    let featMap = srsMap.get(sectionId);
    if (!(featMap instanceof Y.Map)) {
        featMap = new Y.Map();
        srsMap.set(sectionId, featMap);
    }
    if (featMap.size > 0 || !Array.isArray(features)) return featMap;

    features.slice(0, COLLAB_LIMITS.MAX_COLLECTION_ITEMS).forEach((feat, idx) => {
        if (!feat || typeof feat !== 'object') return;
        const id = coercePlainString(feat.id) || `feat-${idx + 1}`;
        const rec = new Y.Map();
        featMap.set(id, rec);
        rec.set('id', id);
        rec.set('sortKey', formatSortKey(idx));
        rec.set('deleted', false);
        rec.set('name', new Y.Text(coercePlainString(feat.name)));
        rec.set('description', new Y.Text(coercePlainString(feat.description)));
        hydrateStringList(rec, 'stimulusResponseSequences', feat.stimulusResponseSequences || [], `${id}-srs`);
        hydrateRequirementList(rec, 'functionalRequirements', feat.functionalRequirements || [], `${id}-fr`);
        if (feat.status) rec.set('status', String(feat.status));
        if (Array.isArray(feat.verification_files)) {
            rec.set('verificationFilesJson', JSON.stringify(feat.verification_files));
        }
    });
    return featMap;
}

function decodeFeatureList(collectionMap) {
    return sortCollectionEntries(collectionMap).map(({ record }) => {
        const out = {
            name: readYText(record, 'name', ''),
            description: readYText(record, 'description', ''),
            stimulusResponseSequences: decodeStringList(record.get('stimulusResponseSequences')),
            functionalRequirements: decodeRequirementList(record.get('functionalRequirements'))
        };
        const explicitId = record.get('id');
        if (typeof explicitId === 'string' && !explicitId.startsWith('feat-')) out.id = explicitId;
        const status = record.get('status');
        if (typeof status === 'string' && status) out.status = status;
        const vfRaw = record.get('verificationFilesJson');
        if (typeof vfRaw === 'string' && vfRaw) {
            try { out.verification_files = JSON.parse(vfRaw); } catch { /* ignore */ }
        }
        return out;
    });
}

function hydrateStructuredRows(parentMap, key, items, specFields, prefix) {
    let map = parentMap.get(key);
    if (!(map instanceof Y.Map)) {
        map = new Y.Map();
        parentMap.set(key, map);
    }
    if (map.size > 0 || !Array.isArray(items)) return map;

    items.slice(0, COLLAB_LIMITS.MAX_COLLECTION_ITEMS).forEach((item, idx) => {
        if (!item || typeof item !== 'object') return;
        const id = coercePlainString(item.id) || `${prefix}-${idx + 1}`;
        const rec = new Y.Map();
        map.set(id, rec);
        rec.set('id', id);
        rec.set('sortKey', formatSortKey(idx));
        rec.set('deleted', false);
        for (const f of specFields) {
            if (f.kind === 'string-list') {
                hydrateStringList(rec, f.name, Array.isArray(item[f.name]) ? item[f.name] : [], `${id}-${f.name}`);
            } else if (f.kind === 'scalar') {
                if (item[f.name] !== undefined) rec.set(f.name, String(item[f.name]));
            } else {
                rec.set(f.name, new Y.Text(coercePlainString(item[f.name])));
            }
        }
    });
    return map;
}

function decodeStructuredRows(collectionMap, specFields) {
    return sortCollectionEntries(collectionMap).map(({ record }) => {
        const obj = {};
        for (const f of specFields) {
            if (f.kind === 'string-list') {
                obj[f.name] = decodeStringList(record.get(f.name));
            } else if (f.kind === 'scalar') {
                const v = record.get(f.name);
                if (v !== undefined) obj[f.name] = v;
            } else {
                const v = readYText(record, f.name, '');
                if (v || f.required) obj[f.name] = v;
            }
        }
        return obj;
    });
}

const STRUCTURED_SCHEMAS = Object.freeze({
    'user-classes': [
        { name: 'userClass', required: true },
        { name: 'characteristics', required: true }
    ],
    stakeholders: [
        { name: 'role', required: true },
        { name: 'interest', required: true }
    ],
    personas: [
        { name: 'name', required: true },
        { name: 'description', required: false },
        { name: 'goals', kind: 'string-list' }
    ],
    'user-stories': [
        { name: 'id', required: false },
        { name: 'epic', required: false },
        { name: 'role', required: true },
        { name: 'action', required: false },
        { name: 'feature', required: false },
        { name: 'benefit', required: false },
        { name: 'acceptanceCriteria', kind: 'string-list' }
    ],
    issues: [
        { name: 'issue', required: true },
        { name: 'impact', required: false },
        { name: 'mitigation', required: false }
    ],
    glossary: [
        { name: 'term', required: true },
        { name: 'definition', required: true }
    ],
    revisionHistory: [
        { name: 'version', required: true },
        { name: 'date', required: true },
        { name: 'description', required: true },
        { name: 'author', required: true }
    ],
    additionalDiagrams: [
        { name: 'type', required: false },
        { name: 'title', required: true },
        { name: 'appliesTo', required: false },
        { name: 'rationale', required: false },
        { name: 'syntaxExplanation', required: false },
        { name: 'code', required: true },
        { name: 'caption', required: false }
    ],
    'traceability-matrix': [
        { name: 'sourceReqId', required: true },
        { name: 'targetReqId', required: true },
        { name: 'verificationId', required: false },
        { name: 'coverageStatus', required: false },
        { name: 'notes', required: false }
    ]
});

const tableRowSpecFields = (section, items = []) => {
    if (Array.isArray(section?.columns) && section.columns.length > 0) {
        return section.columns.map((c) => ({ name: c.id || c.key, required: Boolean(c.required) }));
    }
    const keys = new Set();
    for (const row of Array.isArray(items) ? items : []) {
        if (row && typeof row === 'object' && !Array.isArray(row)) {
            for (const key of Object.keys(row)) {
                if (key !== 'id' && key !== 'sortKey' && key !== 'deleted') keys.add(key);
            }
        }
    }
    return [...keys].map((name) => ({ name, required: false }));
};

function resolveCollabFormatSpec(data, explicitFormatId = null, doc = null, customSpec = null) {
    if (customSpec && typeof customSpec === 'object' && Array.isArray(customSpec.sections)) {
        return customSpec;
    }
    if (data?.formatSpecSnapshot && typeof data.formatSpecSnapshot === 'object' && Array.isArray(data.formatSpecSnapshot.sections)) {
        return data.formatSpecSnapshot;
    }
    if (doc) {
        const metaSpecRaw = doc.getMap('meta')?.get('formatSpecJson');
        if (typeof metaSpecRaw === 'string' && metaSpecRaw) {
            try {
                const parsed = JSON.parse(metaSpecRaw);
                if (parsed && Array.isArray(parsed.sections)) return parsed;
            } catch { /* ignore */ }
        }
    }
    const formatId = explicitFormatId || doc?.getMap('meta')?.get('formatId') || resolveFormatId(data) || DEFAULT_FORMAT_ID;
    return getFormatSpec(formatId);
}

function hydrateDiagramsSection(srsMap, sectionId, sectionVal, topAppendices) {
    let diagRoot = srsMap.get(sectionId);
    if (!(diagRoot instanceof Y.Map)) {
        diagRoot = new Y.Map();
        srsMap.set(sectionId, diagRoot);
    }
    if (diagRoot.size > 0) return diagRoot;

    const rawModels = (topAppendices && typeof topAppendices === 'object' && topAppendices.analysisModels)
        || (sectionVal && typeof sectionVal === 'object' && sectionVal.analysisModels)
        || (sectionVal && typeof sectionVal === 'object' ? sectionVal : {});

    const modelsMap = new Y.Map();
    diagRoot.set('analysisModels', modelsMap);
    for (const slot of ['flowchartDiagram', 'sequenceDiagram', 'entityRelationshipDiagram']) {
        const raw = rawModels[slot];
        if (!raw) continue;
        const slotMap = new Y.Map();
        modelsMap.set(slot, slotMap);
        if (typeof raw === 'string') {
            slotMap.set('shape', 'string');
            slotMap.set('code', new Y.Text(raw));
        } else if (typeof raw === 'object') {
            slotMap.set('shape', 'object');
            slotMap.set('code', new Y.Text(coercePlainString(raw.code)));
            slotMap.set('caption', new Y.Text(coercePlainString(raw.caption)));
            if (raw.syntaxExplanation !== undefined) {
                slotMap.set('syntaxExplanation', new Y.Text(coercePlainString(raw.syntaxExplanation)));
            }
        }
    }

    if (Array.isArray(rawModels.additionalDiagrams)) {
        hydrateStructuredRows(modelsMap, 'additionalDiagrams', rawModels.additionalDiagrams, STRUCTURED_SCHEMAS.additionalDiagrams, 'diag');
    }
    if (rawModels.dataFlowDiagram !== undefined) {
        modelsMap.set('dataFlowDiagramJson', new Y.Text(JSON.stringify(rawModels.dataFlowDiagram)));
    }

    const tbd = topAppendices?.tbdList || sectionVal?.tbdList;
    if (Array.isArray(tbd)) {
        hydrateStringList(diagRoot, 'tbdList', tbd, 'tbd');
    }
    return diagRoot;
}

function decodeDiagramsSection(diagRoot, fallbackRaw) {
    const existing = fallbackRaw && typeof fallbackRaw === 'object' ? structuredClone(fallbackRaw) : {};
    if (!(diagRoot instanceof Y.Map)) return existing;

    const modelsMap = diagRoot.get('analysisModels');
    const modelsOut = existing.analysisModels && typeof existing.analysisModels === 'object'
        ? { ...existing.analysisModels }
        : {};

    if (modelsMap instanceof Y.Map) {
        for (const slot of ['flowchartDiagram', 'sequenceDiagram', 'entityRelationshipDiagram']) {
            const slotMap = modelsMap.get(slot);
            if (!(slotMap instanceof Y.Map)) {
                delete modelsOut[slot];
                continue;
            }
            if (slotMap.get('shape') === 'string') {
                modelsOut[slot] = readYText(slotMap, 'code', '');
            } else {
                const obj = {
                    code: readYText(slotMap, 'code', ''),
                    caption: readYText(slotMap, 'caption', '')
                };
                if (slotMap.has('syntaxExplanation')) {
                    obj.syntaxExplanation = readYText(slotMap, 'syntaxExplanation', '');
                }
                modelsOut[slot] = obj;
            }
        }
        if (modelsMap.get('additionalDiagrams') instanceof Y.Map) {
            modelsOut.additionalDiagrams = decodeStructuredRows(modelsMap.get('additionalDiagrams'), STRUCTURED_SCHEMAS.additionalDiagrams);
        }
        const dfdVal = modelsMap.get('dataFlowDiagramJson');
        const dfdRaw = dfdVal instanceof Y.Text ? dfdVal.toString() : dfdVal;
        if (typeof dfdRaw === 'string' && dfdRaw) {
            try { modelsOut.dataFlowDiagram = JSON.parse(dfdRaw); } catch { /* ignore */ }
        } else {
            delete modelsOut.dataFlowDiagram;
        }
    }

    const out = { ...existing, analysisModels: modelsOut };
    if (diagRoot.get('tbdList') instanceof Y.Map) {
        out.tbdList = decodeStringList(diagRoot.get('tbdList'));
    }
    return out;
}

/**
 * Populate an empty/fresh Y.Doc from a serialized `resultJson` payload in one transaction,
 * parameterized cleanly by the FormatSpec so all 4 SRS standards share one CRDT codec.
 */
export function hydrateYDocFromResultJson(doc, resultJson = {}, explicitFormatId = null, origin = LOCAL_ORIGIN, customSpec = null) {
    const data = resultJson && typeof resultJson === 'object' ? resultJson : {};
    const spec = resolveCollabFormatSpec(data, explicitFormatId, doc, customSpec);

    doc.transact(() => {
        const meta = doc.getMap('meta');
        if (!meta.has('schemaVersion')) meta.set('schemaVersion', COLLAB_CONTRACT_VERSION);
        if (!meta.has('formatId')) meta.set('formatId', spec.id);
        if ((customSpec || data.formatSpecSnapshot) && !meta.has('formatSpecJson')) {
            meta.set('formatSpecJson', JSON.stringify(spec));
        }
        ensureYText(meta, 'projectTitle', data.projectTitle || data.title || '');

        const srs = doc.getMap('srs');
        for (const section of spec.sections) {
            const val = data[section.id];
            switch (section.kind) {
                case 'prose':
                    ensureYText(srs, section.id, val);
                    break;
                case 'list':
                    hydrateStringList(srs, section.id, Array.isArray(val) ? val : [], section.id);
                    break;
                case 'group': {
                    const grpMap = srs.get(section.id) instanceof Y.Map ? srs.get(section.id) : new Y.Map();
                    if (!(srs.get(section.id) instanceof Y.Map)) srs.set(section.id, grpMap);
                    const grpVal = val && typeof val === 'object' ? val : {};
                    for (const field of section.fields || []) {
                        if (field.kind === 'prose') {
                            ensureYText(grpMap, field.id, grpVal[field.id]);
                        } else if (field.kind === 'list') {
                            hydrateStringList(grpMap, field.id, Array.isArray(grpVal[field.id]) ? grpVal[field.id] : [], field.id);
                        } else if (field.kind === 'user-classes') {
                            hydrateStructuredRows(grpMap, field.id, Array.isArray(grpVal[field.id]) ? grpVal[field.id] : [], STRUCTURED_SCHEMAS['user-classes'], field.id);
                        } else if (field.kind === 'shell-list') {
                            hydrateRequirementList(grpMap, field.id, Array.isArray(grpVal[field.id]) ? grpVal[field.id] : [], field.id);
                        }
                    }
                    break;
                }
                case 'feature-list':
                    hydrateFeatureList(srs, section.id, Array.isArray(val) ? val : []);
                    break;
                case 'requirement-group':
                    hydrateRequirementList(srs, section.id, Array.isArray(val) ? val : [], section.id);
                    break;
                case 'user-classes':
                case 'stakeholders':
                case 'personas':
                case 'user-stories':
                case 'issues':
                case 'glossary':
                case 'traceability-matrix':
                    hydrateStructuredRows(srs, section.id, Array.isArray(val) ? val : [], STRUCTURED_SCHEMAS[section.kind], section.id);
                    break;
                case 'table':
                    hydrateStructuredRows(srs, section.id, Array.isArray(val) ? val : [], tableRowSpecFields(section, val), section.id);
                    break;
                case 'diagrams':
                    hydrateDiagramsSection(srs, section.id, val, data.appendices);
                    break;
                default:
                    ensureYText(srs, section.id, val);
            }
        }

        if (Array.isArray(data.revisionHistory)) {
            hydrateStructuredRows(srs, 'revisionHistory', data.revisionHistory, STRUCTURED_SCHEMAS.revisionHistory, 'rev');
        }
    }, origin);

    return doc;
}

/**
 * Project live CRDT state back into `AnalysisResult` JSON, preserving non-CRDT server metadata
 * (`formatName`, `qualityAudit`, `layer3Status`, `benchmarks`) safely.
 */
export function yDocToResultJson(doc, baseResultJson = {}, explicitFormatId = null, customSpec = null) {
    const base = baseResultJson && typeof baseResultJson === 'object' ? structuredClone(baseResultJson) : {};
    const meta = doc.getMap('meta');
    const srs = doc.getMap('srs');
    const spec = resolveCollabFormatSpec(base, explicitFormatId, doc, customSpec);

    const out = {
        ...base,
        formatId: spec.id,
        formatName: spec.name,
        projectTitle: readYText(meta, 'projectTitle', base.projectTitle || '')
    };

    for (const section of spec.sections) {
        switch (section.kind) {
            case 'prose':
                out[section.id] = readYText(srs, section.id, coercePlainString(base[section.id]));
                break;
            case 'list':
                if (srs.get(section.id) instanceof Y.Map) {
                    out[section.id] = decodeStringList(srs.get(section.id));
                }
                break;
            case 'group': {
                const grpMap = srs.get(section.id);
                if (!(grpMap instanceof Y.Map)) break;
                const grpOut = base[section.id] && typeof base[section.id] === 'object' ? { ...base[section.id] } : {};
                for (const field of section.fields || []) {
                    if (field.kind === 'prose') {
                        grpOut[field.id] = readYText(grpMap, field.id, coercePlainString(grpOut[field.id]));
                    } else if (field.kind === 'list' && grpMap.get(field.id) instanceof Y.Map) {
                        grpOut[field.id] = decodeStringList(grpMap.get(field.id));
                    } else if (field.kind === 'user-classes' && grpMap.get(field.id) instanceof Y.Map) {
                        grpOut[field.id] = decodeStructuredRows(grpMap.get(field.id), STRUCTURED_SCHEMAS['user-classes']);
                    } else if (field.kind === 'shell-list' && grpMap.get(field.id) instanceof Y.Map) {
                        grpOut[field.id] = decodeRequirementList(grpMap.get(field.id));
                    }
                }
                out[section.id] = grpOut;
                break;
            }
            case 'feature-list':
                if (srs.get(section.id) instanceof Y.Map) {
                    out[section.id] = decodeFeatureList(srs.get(section.id));
                }
                break;
            case 'requirement-group':
                if (srs.get(section.id) instanceof Y.Map) {
                    out[section.id] = decodeRequirementList(srs.get(section.id));
                }
                break;
            case 'user-classes':
            case 'stakeholders':
            case 'personas':
            case 'user-stories':
            case 'issues':
            case 'glossary':
            case 'traceability-matrix':
                if (srs.get(section.id) instanceof Y.Map) {
                    out[section.id] = decodeStructuredRows(srs.get(section.id), STRUCTURED_SCHEMAS[section.kind]);
                }
                break;
            case 'table':
                if (srs.get(section.id) instanceof Y.Map) {
                    out[section.id] = decodeStructuredRows(srs.get(section.id), tableRowSpecFields(section, base[section.id]));
                }
                break;
            case 'diagrams':
                if (srs.get(section.id) instanceof Y.Map) {
                    out[section.id] = decodeDiagramsSection(srs.get(section.id), base[section.id]);
                }
                break;
        }
    }

    if (srs.get('revisionHistory') instanceof Y.Map) {
        out.revisionHistory = decodeStructuredRows(srs.get('revisionHistory'), STRUCTURED_SCHEMAS.revisionHistory);
    }
    return out;
}

function replaceCollectionFromArray(doc, parentMap, key, itemType, items, origin) {
    let map = parentMap.get(key);
    if (!(map instanceof Y.Map)) {
        map = new Y.Map();
        parentMap.set(key, map);
    }
    for (const entry of sortCollectionEntries(map)) {
        entry.record.set('deleted', true);
    }
    for (const item of Array.isArray(items) ? items : []) {
        addCollectionRecord(doc, map, itemType, itemType === 'string' ? { text: coercePlainString(item) } : item, origin);
    }
}

/**
 * Re-apply ONLY the sections that differ between `baselineJson` and `updatedJson`
 * onto an active `doc`, preserving untouched sections during cross-epoch recovery.
 */
export function applyChangedResultSectionsToYDoc(doc, baselineJson = {}, updatedJson = {}, explicitFormatId = null, origin = LOCAL_ORIGIN, customSpec = null) {
    const base = baselineJson && typeof baselineJson === 'object' ? baselineJson : {};
    const next = updatedJson && typeof updatedJson === 'object' ? updatedJson : {};
    const spec = resolveCollabFormatSpec(next, explicitFormatId, doc, customSpec) || resolveCollabFormatSpec(base, explicitFormatId, doc, customSpec);
    let touched = false;

    doc.transact(() => {
        const meta = doc.getMap('meta');
        const srs = doc.getMap('srs');
        if (coercePlainString(base.projectTitle) !== coercePlainString(next.projectTitle)) {
            const titleText = ensureYText(meta, 'projectTitle', '');
            if (applyTextDiffToYText(doc, titleText, coercePlainString(next.projectTitle), origin)) touched = true;
        }

        for (const section of spec.sections) {
            const prevVal = base[section.id];
            const nextVal = next[section.id];
            if (JSON.stringify(prevVal ?? null) === JSON.stringify(nextVal ?? null)) continue;

            touched = true;
            switch (section.kind) {
                case 'prose': {
                    const text = ensureYText(srs, section.id, '');
                    applyTextDiffToYText(doc, text, coercePlainString(nextVal), origin);
                    break;
                }
                case 'list':
                    replaceCollectionFromArray(doc, srs, section.id, 'string', nextVal, origin);
                    break;
                case 'group': {
                    const grpMap = srs.get(section.id) instanceof Y.Map ? srs.get(section.id) : new Y.Map();
                    if (!(srs.get(section.id) instanceof Y.Map)) srs.set(section.id, grpMap);
                    const prevObj = prevVal && typeof prevVal === 'object' ? prevVal : {};
                    const nextObj = nextVal && typeof nextVal === 'object' ? nextVal : {};
                    for (const field of section.fields || []) {
                        if (JSON.stringify(prevObj[field.id] ?? null) === JSON.stringify(nextObj[field.id] ?? null)) continue;
                        if (field.kind === 'prose') {
                            applyTextDiffToYText(doc, ensureYText(grpMap, field.id, ''), coercePlainString(nextObj[field.id]), origin);
                        } else if (field.kind === 'list') {
                            replaceCollectionFromArray(doc, grpMap, field.id, 'string', nextObj[field.id], origin);
                        } else if (field.kind === 'shell-list') {
                            replaceCollectionFromArray(doc, grpMap, field.id, 'requirement', nextObj[field.id], origin);
                        } else if (field.kind === 'user-classes') {
                            replaceCollectionFromArray(doc, grpMap, field.id, 'user-classes', nextObj[field.id], origin);
                        }
                    }
                    break;
                }
                case 'feature-list':
                    replaceCollectionFromArray(doc, srs, section.id, 'feature', nextVal, origin);
                    break;
                case 'requirement-group':
                    replaceCollectionFromArray(doc, srs, section.id, 'requirement', nextVal, origin);
                    break;
                case 'user-classes':
                case 'stakeholders':
                case 'personas':
                case 'user-stories':
                case 'issues':
                case 'glossary':
                case 'traceability-matrix':
                    replaceCollectionFromArray(doc, srs, section.id, section.kind, nextVal, origin);
                    break;
                case 'table':
                    replaceCollectionFromArray(doc, srs, section.id, tableRowSpecFields(section, nextVal), nextVal, origin);
                    break;
                case 'diagrams': {
                    let diagRoot = srs.get(section.id);
                    if (!(diagRoot instanceof Y.Map)) {
                        diagRoot = new Y.Map();
                        srs.set(section.id, diagRoot);
                    }
                    let modelsMap = diagRoot.get('analysisModels');
                    if (!(modelsMap instanceof Y.Map)) {
                        modelsMap = new Y.Map();
                        diagRoot.set('analysisModels', modelsMap);
                    }
                    const nextModels = (nextVal && typeof nextVal === 'object' && nextVal.analysisModels) || {};
                    for (const slot of ['flowchartDiagram', 'sequenceDiagram', 'entityRelationshipDiagram']) {
                        const raw = nextModels[slot];
                        if (!raw) {
                            modelsMap.delete(slot);
                            continue;
                        }
                        let slotMap = modelsMap.get(slot);
                        if (!(slotMap instanceof Y.Map)) {
                            slotMap = new Y.Map();
                            modelsMap.set(slot, slotMap);
                        }
                        if (typeof raw === 'string') {
                            slotMap.set('shape', 'string');
                            slotMap.delete('caption');
                            slotMap.delete('syntaxExplanation');
                            applyTextDiffToYText(doc, ensureYText(slotMap, 'code', ''), raw, origin);
                        } else if (typeof raw === 'object') {
                            slotMap.set('shape', 'object');
                            applyTextDiffToYText(doc, ensureYText(slotMap, 'code', ''), coercePlainString(raw.code), origin);
                            applyTextDiffToYText(doc, ensureYText(slotMap, 'caption', ''), coercePlainString(raw.caption), origin);
                            if (raw.syntaxExplanation !== undefined) {
                                applyTextDiffToYText(doc, ensureYText(slotMap, 'syntaxExplanation', ''), coercePlainString(raw.syntaxExplanation), origin);
                            } else {
                                slotMap.delete('syntaxExplanation');
                            }
                        }
                    }
                    if (Array.isArray(nextModels.additionalDiagrams)) {
                        replaceCollectionFromArray(doc, modelsMap, 'additionalDiagrams', 'additionalDiagrams', nextModels.additionalDiagrams, origin);
                    } else if ('additionalDiagrams' in nextModels || Object.keys(nextModels).length === 0) {
                        replaceCollectionFromArray(doc, modelsMap, 'additionalDiagrams', 'additionalDiagrams', [], origin);
                    }
                    if (nextModels.dataFlowDiagram !== undefined && nextModels.dataFlowDiagram !== null) {
                        const dfdStr = JSON.stringify(nextModels.dataFlowDiagram);
                        const existingDfd = modelsMap.get('dataFlowDiagramJson');
                        if (existingDfd instanceof Y.Text) {
                            applyTextDiffToYText(doc, existingDfd, dfdStr, origin);
                        } else {
                            modelsMap.set('dataFlowDiagramJson', new Y.Text(dfdStr));
                        }
                    } else {
                        modelsMap.delete('dataFlowDiagramJson');
                    }
                    if (nextVal && typeof nextVal === 'object' && 'tbdList' in nextVal) {
                        replaceCollectionFromArray(
                            doc,
                            diagRoot,
                            'tbdList',
                            'string',
                            Array.isArray(nextVal.tbdList) ? nextVal.tbdList : [],
                            origin
                        );
                    }
                    break;
                }
            }
        }
    }, origin);

    return touched;
}

export function addCollectionRecord(doc, collectionMap, itemType, initialFields = {}, origin = LOCAL_ORIGIN) {
    if (!(collectionMap instanceof Y.Map)) throw new Error('Collection map required');
    const existing = sortCollectionEntries(collectionMap);
    if (existing.length >= COLLAB_LIMITS.MAX_COLLECTION_ITEMS) {
        throw Object.assign(new Error(`Maximum of ${COLLAB_LIMITS.MAX_COLLECTION_ITEMS} items per collection reached`), { statusCode: 400 });
    }
    const lastKey = existing.length > 0 ? existing[existing.length - 1].sortKey : '';
    const recordPrefix = Array.isArray(itemType) ? 'row' : itemType;
    const newId = makeRecordId(recordPrefix, existing.length + 1);

    doc.transact(() => {
        const rec = new Y.Map();
        collectionMap.set(newId, rec);
        rec.set('id', newId);
        rec.set('sortKey', sortKeyBetween(lastKey, ''));
        rec.set('deleted', false);

        if (Array.isArray(itemType)) {
            for (const f of itemType) {
                rec.set(f.name, new Y.Text(coercePlainString(initialFields[f.name])));
            }
        } else if (itemType === 'table') {
            if (initialFields && typeof initialFields === 'object') {
                for (const [colKey, colVal] of Object.entries(initialFields)) {
                    if (colKey === 'id' || colKey === 'sortKey' || colKey === 'deleted') continue;
                    rec.set(colKey, new Y.Text(coercePlainString(colVal)));
                }
            }
        } else if (itemType === 'string') {
            rec.set('text', new Y.Text(coercePlainString(initialFields.text ?? initialFields)));
        } else if (itemType === 'requirement') {
            const isStringShape = typeof initialFields === 'string' || initialFields.shape === 'string';
            rec.set('shape', isStringShape ? 'string' : 'object');
            rec.set('description', new Y.Text(coercePlainString(typeof initialFields === 'string' ? initialFields : initialFields.description)));
            if (!isStringShape) {
                rec.set('reqId', new Y.Text(coercePlainString(initialFields.id)));
                rec.set('rationale', new Y.Text(coercePlainString(initialFields.rationale)));
                rec.set('fitCriterion', new Y.Text(coercePlainString(initialFields.fitCriterion)));
                rec.set('verificationMethod', new Y.Text(coercePlainString(initialFields.verificationMethod)));
                rec.set('source', new Y.Text(coercePlainString(initialFields.source)));
                const extraAttrs = {};
                const reservedKeys = new Set(['id', 'shape', 'description', 'rationale', 'fitCriterion', 'verificationMethod', 'source', 'metadata']);
                for (const [k, v] of Object.entries(initialFields)) {
                    if (!reservedKeys.has(k) && v !== undefined) extraAttrs[k] = v;
                }
                if (Object.keys(extraAttrs).length > 0) {
                    rec.set('customAttrsJson', JSON.stringify(extraAttrs));
                }
            }
        } else if (itemType === 'feature') {
            rec.set('name', new Y.Text(coercePlainString(initialFields.name || 'New Feature')));
            rec.set('description', new Y.Text(coercePlainString(initialFields.description || '')));
            hydrateStringList(rec, 'stimulusResponseSequences', initialFields.stimulusResponseSequences || [], `${newId}-srs`);
            hydrateRequirementList(rec, 'functionalRequirements', initialFields.functionalRequirements || [], `${newId}-fr`);
        } else if (STRUCTURED_SCHEMAS[itemType]) {
            for (const f of STRUCTURED_SCHEMAS[itemType]) {
                if (f.kind === 'string-list') {
                    hydrateStringList(rec, f.name, Array.isArray(initialFields[f.name]) ? initialFields[f.name] : [], `${newId}-${f.name}`);
                } else if (f.kind === 'scalar') {
                    if (initialFields[f.name] !== undefined) rec.set(f.name, String(initialFields[f.name]));
                } else {
                    rec.set(f.name, new Y.Text(coercePlainString(initialFields[f.name])));
                }
            }
        }
    }, origin);

    return newId;
}

export function deleteCollectionRecord(doc, collectionMap, recordId, origin = LOCAL_ORIGIN) {
    if (!(collectionMap instanceof Y.Map)) return false;
    const rec = collectionMap.get(recordId);
    if (!(rec instanceof Y.Map) || rec.get('deleted') === true) return false;
    doc.transact(() => {
        // Soft tombstone on shared Y.Map guarantees delete-wins over concurrent edits/moves.
        rec.set('deleted', true);
    }, origin);
    return true;
}

/**
 * Validate untrusted binary Yjs update against an isolated candidate doc before committing.
 */
export function validateAndApplyUntrustedUpdate(currentStateBytes, incomingUpdateBytes, baseResultJson = {}, explicitFormatId = null) {
    if (!(incomingUpdateBytes instanceof Uint8Array) || incomingUpdateBytes.byteLength === 0) {
        throw Object.assign(new Error('Collaborative update payload is empty'), { statusCode: 400 });
    }
    if (incomingUpdateBytes.byteLength > COLLAB_LIMITS.MAX_UPDATE_BYTES) {
        throw Object.assign(new Error('Collaborative update exceeds 256 KB limit'), { statusCode: 413 });
    }

    const candidate = new Y.Doc();
    try {
        if (currentStateBytes && currentStateBytes.byteLength > 0) {
            Y.applyUpdate(candidate, currentStateBytes);
        } else {
            hydrateYDocFromResultJson(candidate, baseResultJson, explicitFormatId);
        }

        Y.applyUpdate(candidate, incomingUpdateBytes);

        for (const rootName of candidate.share.keys()) {
            if (!ALLOWED_YDOC_ROOTS.has(rootName)) {
                throw Object.assign(new Error(`Disallowed Yjs root type: ${rootName}`), { statusCode: 400 });
            }
        }

        const encoded = Y.encodeStateAsUpdate(candidate);
        if (encoded.byteLength > COLLAB_LIMITS.MAX_DOC_STATE_BYTES) {
            throw Object.assign(new Error('Collaborative document exceeds maximum size limit'), { statusCode: 413 });
        }

        const projectedResultJson = yDocToResultJson(candidate, baseResultJson, explicitFormatId);
        const stateVector = Y.encodeStateVector(candidate);
        return {
            doc: candidate,
            stateBytes: encoded,
            stateVector,
            projectedResultJson
        };
    } catch (err) {
        if (err.statusCode) throw err;
        throw Object.assign(new Error(`Invalid collaborative update: ${err.message}`), { statusCode: 400 });
    }
}
