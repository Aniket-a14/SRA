import { sanitizeMermaidCode } from './mermaidUtils.js';

const RESERVED_FLOWCHART_IDS = new Set([
    'end',
    'subgraph',
    'class',
    'style',
    'linkstyle',
    'classdef',
    'click',
    'call',
    'direction',
    'graph',
    'flowchart',
]);

const VALID_DIRECTIONS = new Set(['LR', 'RL', 'TB', 'TD', 'BT']);

/**
 * Normalize diagram direction, converting Mermaid alias `TD` to `TB` if needed
 * while keeping valid flowchart directions.
 */
export function normalizeDirection(direction, fallback = 'LR') {
    const upper = typeof direction === 'string' ? direction.trim().toUpperCase() : '';
    if (VALID_DIRECTIONS.has(upper)) {
        return upper === 'TD' ? 'TB' : upper;
    }
    return fallback;
}

/**
 * Sanitize an arbitrary label for inclusion inside Mermaid double quotes `"..."`.
 */
export function escapeMermaidLabel(rawLabel, fallback = 'Node') {
    const normalized = String(rawLabel ?? '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/["`]/g, "'")
        .replace(/[<>]/g, (ch) => (ch === '<' ? '(' : ')'))
        .replace(/\s{2,}/g, ' ')
        .trim();
    return normalized || fallback;
}

// Index scan instead of /^_+|_+$/g, which backtracks quadratically on long runs of "_".
function trimUnderscores(text) {
    let start = 0;
    let end = text.length;
    while (start < end && text[start] === '_') start++;
    while (end > start && text[end - 1] === '_') end--;
    return text.slice(start, end);
}

/**
 * Sanitize a DFD node ID into a safe Mermaid identifier without dots or reserved keywords.
 */
export function sanitizeDfdNodeId(rawId, index = 0) {
    let clean = trimUnderscores(String(rawId ?? '').trim().replace(/[^A-Za-z0-9_]+/g, '_'));

    if (!clean) {
        clean = `N${index + 1}`;
    }
    if (/^[0-9]/.test(clean) || RESERVED_FLOWCHART_IDS.has(clean.toLowerCase())) {
        clean = `dfd_${clean}`;
    }
    return clean;
}

function defaultTitleForLevel(level, parentProcessId = null, customTitle = null) {
    if (customTitle && String(customTitle).trim()) {
        return String(customTitle).trim();
    }
    if (level === 0) return 'Context Diagram (Level 0)';
    if (level === 1) return 'Process Decomposition (Level 1)';
    if (parentProcessId) return `Level ${level} Sub-Process Decomposition (${parentProcessId})`;
    return `Level ${level} Decomposition`;
}

function formatNodeDisplayLabel(node) {
    const rawId = typeof node?.id === 'string' ? node.id.trim() : '';
    const rawLabel = typeof node?.label === 'string' ? node.label.trim() : '';
    const base = rawLabel || rawId || 'Unnamed';
    if (!rawId || base.toUpperCase().startsWith(`${rawId.toUpperCase()}:`) || base.toUpperCase().startsWith(`${rawId.toUpperCase()} `)) {
        return escapeMermaidLabel(base);
    }
    return escapeMermaidLabel(`${rawId}: ${base}`);
}

function normalizeNodeType(rawType, rawId = '') {
    const t = String(rawType || '').toLowerCase().trim();
    if (t === 'external_entity' || t === 'external' || t === 'entity' || t === 'actor') {
        return 'external_entity';
    }
    if (t === 'data_store' || t === 'datastore' || t === 'store' || t === 'database') {
        return 'data_store';
    }
    if (t === 'process' || t === 'system') {
        return 'process';
    }
    const idUpper = String(rawId || '').toUpperCase();
    if (idUpper.startsWith('EE') || idUpper.startsWith('E')) return 'external_entity';
    if (idUpper.startsWith('D')) return 'data_store';
    return 'process';
}

/**
 * Compile a single DFD level object `{ nodes, flows, ... }` into valid Mermaid 12.4 flowchart syntax.
 *
 * @param {Object} levelObj
 * @param {Object} [options]
 * @param {string} [options.direction] - 'LR' or 'TB'
 * @param {number} [options.levelNumber] - fallback level index
 * @returns {string}
 */
export function compileDfdLevelToMermaid(levelObj, options = {}) {
    if (typeof levelObj === 'string') {
        return sanitizeMermaidCode(levelObj, 'flowchartDiagram');
    }
    if (!levelObj || typeof levelObj !== 'object') {
        return '';
    }

    const levelNum = Number.isFinite(Number(levelObj.level))
        ? Number(levelObj.level)
        : (Number.isFinite(Number(options.levelNumber)) ? Number(options.levelNumber) : 0);

    const fallbackDirection = levelNum === 0 ? 'LR' : 'TB';
    const direction = normalizeDirection(options.direction || levelObj.direction, fallbackDirection);

    const rawNodes = Array.isArray(levelObj.nodes) ? levelObj.nodes : [];
    const rawFlows = Array.isArray(levelObj.flows)
        ? levelObj.flows
        : (Array.isArray(levelObj.edges) ? levelObj.edges : []);

    if (rawNodes.length === 0) {
        if (typeof levelObj.mermaidCode === 'string' && levelObj.mermaidCode.trim()) {
            return sanitizeMermaidCode(levelObj.mermaidCode, 'flowchartDiagram');
        }
        if (typeof levelObj.code === 'string' && levelObj.code.trim()) {
            return sanitizeMermaidCode(levelObj.code, 'flowchartDiagram');
        }
        return '';
    }

    const idMap = new Map();
    const usedIds = new Set();
    const nodeLines = [];

    rawNodes.forEach((node, idx) => {
        if (!node || typeof node !== 'object') return;
        const originalId = String(node.id ?? `N${idx + 1}`).trim() || `N${idx + 1}`;
        let mermaidId = sanitizeDfdNodeId(originalId, idx);
        while (usedIds.has(mermaidId)) {
            mermaidId = `${mermaidId}_${idx + 1}`;
        }
        usedIds.add(mermaidId);
        idMap.set(originalId, mermaidId);

        const kind = normalizeNodeType(node.type, originalId);
        const label = formatNodeDisplayLabel(node);

        if (kind === 'external_entity') {
            nodeLines.push(`    ${mermaidId}["${label}"]:::externalEntity`);
        } else if (kind === 'data_store') {
            nodeLines.push(`    ${mermaidId}[("${label}")]:::dataStore`);
        } else {
            nodeLines.push(`    ${mermaidId}(["${label}"]):::processNode`);
        }
    });

    const edgeLines = [];
    const seenEdges = new Set();

    rawFlows.forEach((flow) => {
        if (!flow || typeof flow !== 'object') return;
        const fromOrig = String(flow.from ?? flow.source ?? '').trim();
        const toOrig = String(flow.to ?? flow.target ?? '').trim();
        const fromId = idMap.get(fromOrig);
        const toId = idMap.get(toOrig);
        if (!fromId || !toId) return;

        const label = flow.label ? escapeMermaidLabel(flow.label, '') : '';
        const dedupKey = `${fromId}->${toId}:${label}`;
        if (seenEdges.has(dedupKey)) return;
        seenEdges.add(dedupKey);

        if (label) {
            edgeLines.push(`    ${fromId} -->|"${label}"| ${toId}`);
        } else {
            edgeLines.push(`    ${fromId} --> ${toId}`);
        }
    });

    if (edgeLines.length === 0 && nodeLines.length === 0) {
        return '';
    }

    const lines = [
        `flowchart ${direction}`,
        ...nodeLines,
        ...edgeLines,
        '    classDef externalEntity fill:#f2f0ec,stroke:#1f1e1b,stroke-width:1.5px,color:#1f1e1b;',
        '    classDef processNode fill:#edf2f7,stroke:#26466d,stroke-width:1.5px,color:#1f1e1b;',
        '    classDef dataStore fill:#eff5f1,stroke:#2f5e48,stroke-width:1.5px,color:#1f1e1b;',
    ];

    return lines.join('\n');
}

function buildNormalizedEntry(levelNumber, rawValue, overrideDirection = null) {
    const levelInt = Math.max(0, Number(levelNumber) || 0);
    const key = `dfd_level_${levelInt}`;
    const exportKey = `dataFlowLevel${levelInt}`;

    if (typeof rawValue === 'string') {
        const mermaidCode = sanitizeMermaidCode(rawValue, 'flowchartDiagram');
        if (!mermaidCode) return null;
        return {
            level: levelInt,
            key,
            exportKey,
            title: defaultTitleForLevel(levelInt),
            parentProcessId: null,
            direction: normalizeDirection(overrideDirection, 'LR'),
            nodes: [],
            flows: [],
            mermaidCode,
        };
    }

    if (!rawValue || typeof rawValue !== 'object') return null;

    const nodes = Array.isArray(rawValue.nodes) ? rawValue.nodes : [];
    const fallbackDirection = (levelInt === 0 || nodes.length <= 8) ? 'LR' : 'TB';
    const rawFlows = Array.isArray(rawValue.flows)
        ? rawValue.flows
        : (Array.isArray(rawValue.edges) ? rawValue.edges : []);
    const nodeIds = new Set(nodes.map((n) => String(n?.id ?? '').trim()).filter(Boolean));
    const normalizedFlows = rawFlows
        .filter((f) => f && typeof f === 'object')
        .map((f) => {
            const from = String(f.from ?? f.source ?? '').trim();
            const to = String(f.to ?? f.target ?? '').trim();
            if (!from || !to) return null;
            return f.from === from && f.to === to ? f : { ...f, from, to };
        })
        .filter(Boolean);
    const flows = nodeIds.size > 0
        ? normalizedFlows.filter((f) => nodeIds.has(f.from) && nodeIds.has(f.to))
        : normalizedFlows;

    const direction = normalizeDirection(overrideDirection || rawValue.direction, fallbackDirection);
    const parentProcessId = rawValue.parentProcessId ? String(rawValue.parentProcessId).trim() : null;
    const title = defaultTitleForLevel(levelInt, parentProcessId, rawValue.title);

    const existingMermaid = sanitizeMermaidCode(rawValue.mermaidCode || rawValue.code || '', 'flowchartDiagram');
    const shouldRecompile = Boolean(overrideDirection) || !existingMermaid;
    const mermaidCode = shouldRecompile && nodes.length > 0
        ? compileDfdLevelToMermaid({ ...rawValue, level: levelInt, nodes, flows }, { direction, levelNumber: levelInt })
        : (existingMermaid || (nodes.length > 0
            ? compileDfdLevelToMermaid({ ...rawValue, level: levelInt, nodes, flows }, { direction, levelNumber: levelInt })
            : ''));

    if (!mermaidCode && nodes.length === 0) return null;

    return {
        level: levelInt,
        key,
        exportKey,
        title,
        parentProcessId,
        direction,
        nodes,
        flows,
        mermaidCode,
    };
}

/**
 * Normalize any supported DFD shape (multi-level `levels`, `dfd_level_*`, `level*`, `{ code }`, or raw string)
 * into an ordered array of normalized levels with deterministic `mermaidCode`.
 *
 * @param {unknown} input
 * @param {{ direction?: string }} [options]
 * @returns {Array<Object>}
 */
export function normalizeDfdLevels(input, options = {}) {
    if (!input) return [];

    const overrideDirection = options?.direction ? normalizeDirection(options.direction, null) : null;

    if (typeof input === 'string') {
        const entry = buildNormalizedEntry(0, input, overrideDirection);
        return entry ? [entry] : [];
    }

    if (typeof input !== 'object') return [];

    const collected = new Map();

    // 1. Canonical ordered `levels` array (Level 0, Level 1, Level 2, ...)
    if (Array.isArray(input.levels)) {
        input.levels.forEach((item, idx) => {
            if (!item || typeof item !== 'object') return;
            const lvl = Number.isFinite(Number(item.level)) ? Number(item.level) : idx;
            const entry = buildNormalizedEntry(lvl, item, overrideDirection);
            if (entry) {
                collected.set(lvl, entry);
            }
        });
    }

    // 2. Indexed keys: dfd_level_0, dfd_level_1, dfd_level_2, ... and level0, level1, level2, ...
    for (const [prop, val] of Object.entries(input)) {
        const match = prop.match(/^(?:dfd_level_|level)(\d+)$/i);
        if (!match) continue;
        const lvl = Number(match[1]);
        if (collected.has(lvl)) continue;
        const entry = buildNormalizedEntry(lvl, val, overrideDirection);
        if (entry) {
            collected.set(lvl, entry);
        }
    }

    // 3. Single `{ mermaidCode | code }` diagram fallback
    if (collected.size === 0) {
        const rootCode = typeof input.mermaidCode === 'string' && input.mermaidCode.trim()
            ? input.mermaidCode
            : (typeof input.code === 'string' && input.code.trim() ? input.code : '');
        if (rootCode) {
            const entry = buildNormalizedEntry(0, rootCode, overrideDirection);
            if (entry) {
                collected.set(0, entry);
            }
        }
    }

    return Array.from(collected.entries())
        .sort(([a], [b]) => a - b)
        .map(([, entry]) => entry);
}

/**
 * Enrich a backend DFD generation result with normalized `levels`, deterministic `mermaidCode`,
 * backward-compatible `dfd_level_0` / `dfd_level_1` / `dfd_level_2+` keys, and clean metadata.
 *
 * @param {Object} rawResult
 * @param {Object} [options]
 * @returns {Object}
 */
export function attachMermaidToDfd(rawResult, options = {}) {
    if (!rawResult || typeof rawResult !== 'object') return rawResult;

    const normalized = normalizeDfdLevels(rawResult, options);
    const out = {
        ...rawResult,
        renderer: 'mermaid',
        levels: normalized.map((entry) => ({
            level: entry.level,
            title: entry.title,
            ...(entry.parentProcessId ? { parentProcessId: entry.parentProcessId } : {}),
            direction: entry.direction,
            nodes: entry.nodes,
            flows: entry.flows,
            mermaidCode: entry.mermaidCode,
        })),
    };

    for (const entry of normalized) {
        out[`dfd_level_${entry.level}`] = {
            title: entry.title,
            ...(entry.parentProcessId ? { parentProcessId: entry.parentProcessId } : {}),
            direction: entry.direction,
            nodes: entry.nodes,
            flows: entry.flows,
            mermaidCode: entry.mermaidCode,
        };
        out[`level${entry.level}`] = entry.mermaidCode;
    }

    return out;
}
