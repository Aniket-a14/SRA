import { sanitizeMermaidCode } from "./mermaid-config";

export type DFDDirection = "LR" | "RL" | "TB" | "BT";

export interface DFDNode {
    id: string;
    type: "external_entity" | "process" | "data_store" | string;
    label: string;
}

export interface DFDFlow {
    from?: string;
    to?: string;
    source?: string;
    target?: string;
    label?: string;
}

export interface DFDLevel {
    level?: number;
    title?: string;
    parentProcessId?: string | null;
    direction?: DFDDirection | string;
    nodes?: DFDNode[];
    flows?: DFDFlow[];
    edges?: DFDFlow[];
    mermaidCode?: string;
    code?: string;
}

export type DFDInput = {
    renderer?: "mermaid" | string;
    levels?: DFDLevel[];
    dfd_level_0?: DFDLevel | string;
    dfd_level_1?: DFDLevel | string;
    dfd_level_2?: DFDLevel | string;
    dfd_level_3?: DFDLevel | string;
    level0?: string | DFDLevel;
    level1?: string | DFDLevel;
    level2?: string | DFDLevel;
    level3?: string | DFDLevel;
    code?: string;
    caption?: string;
    syntaxExplanation?: string;
    [key: string]: unknown;
};

export interface NormalizedDFDLevel {
    level: number;
    key: string;
    exportKey: string;
    title: string;
    parentProcessId: string | null;
    direction: DFDDirection;
    nodes: DFDNode[];
    flows: DFDFlow[];
    mermaidCode: string;
}

const RESERVED_FLOWCHART_IDS = new Set([
    "end",
    "subgraph",
    "class",
    "style",
    "linkstyle",
    "classdef",
    "click",
    "call",
    "direction",
    "graph",
    "flowchart",
]);

const VALID_DIRECTIONS = new Set(["LR", "RL", "TB", "TD", "BT"]);

export function normalizeDirection(
    direction?: string | null,
    fallback: DFDDirection = "LR"
): DFDDirection {
    const upper = typeof direction === "string" ? direction.trim().toUpperCase() : "";
    if (VALID_DIRECTIONS.has(upper)) {
        return (upper === "TD" ? "TB" : upper) as DFDDirection;
    }
    return fallback;
}

export function escapeMermaidLabel(rawLabel: unknown, fallback = "Node"): string {
    const normalized = String(rawLabel ?? "")
        .replace(/[\r\n\t]+/g, " ")
        .replace(/["`]/g, "'")
        .replace(/[<>]/g, (ch) => (ch === "<" ? "(" : ")"))
        .replace(/\s{2,}/g, " ")
        .trim();
    return normalized || fallback;
}

export function sanitizeDfdNodeId(rawId: unknown, index = 0): string {
    let clean = String(rawId ?? "")
        .trim()
        .replace(/[^A-Za-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "");

    if (!clean) {
        clean = `N${index + 1}`;
    }
    if (/^[0-9]/.test(clean) || RESERVED_FLOWCHART_IDS.has(clean.toLowerCase())) {
        clean = `dfd_${clean}`;
    }
    return clean;
}

function defaultTitleForLevel(
    level: number,
    parentProcessId?: string | null,
    customTitle?: string | null
): string {
    if (customTitle && customTitle.trim()) {
        return customTitle.trim();
    }
    if (level === 0) return "Context Diagram (Level 0)";
    if (level === 1) return "Process Decomposition (Level 1)";
    if (parentProcessId) {
        return `Level ${level} Sub-Process Decomposition (${parentProcessId})`;
    }
    return `Level ${level} Decomposition`;
}

function formatNodeDisplayLabel(node: DFDNode): string {
    const rawId = typeof node.id === "string" ? node.id.trim() : "";
    const rawLabel = typeof node.label === "string" ? node.label.trim() : "";
    const base = rawLabel || rawId || "Unnamed";
    if (
        !rawId ||
        base.toUpperCase().startsWith(`${rawId.toUpperCase()}:`) ||
        base.toUpperCase().startsWith(`${rawId.toUpperCase()} `)
    ) {
        return escapeMermaidLabel(base);
    }
    return escapeMermaidLabel(`${rawId}: ${base}`);
}

function normalizeNodeType(rawType?: string, rawId = ""): "external_entity" | "process" | "data_store" {
    const t = String(rawType || "").toLowerCase().trim();
    if (t === "external_entity" || t === "external" || t === "entity" || t === "actor") {
        return "external_entity";
    }
    if (t === "data_store" || t === "datastore" || t === "store" || t === "database") {
        return "data_store";
    }
    if (t === "process" || t === "system") {
        return "process";
    }
    const idUpper = String(rawId || "").toUpperCase();
    if (idUpper.startsWith("EE") || idUpper.startsWith("E")) return "external_entity";
    if (idUpper.startsWith("D")) return "data_store";
    return "process";
}

export function compileDfdLevelToMermaid(
    levelObj: DFDLevel | string | null | undefined,
    options: { direction?: DFDDirection | string | null; levelNumber?: number } = {}
): string {
    if (typeof levelObj === "string") {
        return sanitizeMermaidCode(levelObj);
    }
    if (!levelObj || typeof levelObj !== "object") {
        return "";
    }

    const levelNum = Number.isFinite(Number(levelObj.level))
        ? Number(levelObj.level)
        : (Number.isFinite(Number(options.levelNumber)) ? Number(options.levelNumber) : 0);

    const fallbackDirection: DFDDirection = levelNum === 0 ? "LR" : "TB";
    const direction = normalizeDirection(
        options.direction || levelObj.direction,
        fallbackDirection
    );

    const rawNodes = Array.isArray(levelObj.nodes) ? levelObj.nodes : [];
    const rawFlows = Array.isArray(levelObj.flows)
        ? levelObj.flows
        : (Array.isArray(levelObj.edges) ? levelObj.edges : []);

    if (rawNodes.length === 0) {
        if (typeof levelObj.mermaidCode === "string" && levelObj.mermaidCode.trim()) {
            return sanitizeMermaidCode(levelObj.mermaidCode);
        }
        if (typeof levelObj.code === "string" && levelObj.code.trim()) {
            return sanitizeMermaidCode(levelObj.code);
        }
        return "";
    }

    const idMap = new Map<string, string>();
    const usedIds = new Set<string>();
    const nodeLines: string[] = [];

    rawNodes.forEach((node, idx) => {
        if (!node || typeof node !== "object") return;
        const originalId = String(node.id ?? `N${idx + 1}`).trim() || `N${idx + 1}`;
        let mermaidId = sanitizeDfdNodeId(originalId, idx);
        while (usedIds.has(mermaidId)) {
            mermaidId = `${mermaidId}_${idx + 1}`;
        }
        usedIds.add(mermaidId);
        idMap.set(originalId, mermaidId);

        const kind = normalizeNodeType(node.type, originalId);
        const label = formatNodeDisplayLabel(node);

        if (kind === "external_entity") {
            nodeLines.push(`    ${mermaidId}["${label}"]:::externalEntity`);
        } else if (kind === "data_store") {
            nodeLines.push(`    ${mermaidId}[("${label}")]:::dataStore`);
        } else {
            nodeLines.push(`    ${mermaidId}(["${label}"]):::processNode`);
        }
    });

    const edgeLines: string[] = [];
    const seenEdges = new Set<string>();

    rawFlows.forEach((flow) => {
        if (!flow || typeof flow !== "object") return;
        const fromOrig = String(flow.from ?? flow.source ?? "").trim();
        const toOrig = String(flow.to ?? flow.target ?? "").trim();
        const fromId = idMap.get(fromOrig);
        const toId = idMap.get(toOrig);
        if (!fromId || !toId) return;

        const label = flow.label ? escapeMermaidLabel(flow.label, "") : "";
        const dedupKey = `${fromId}->${toId}:${label}`;
        if (seenEdges.has(dedupKey)) return;
        seenEdges.add(dedupKey);

        if (label) {
            edgeLines.push(`    ${fromId} -->|"${label}"| ${toId}`);
        } else {
            edgeLines.push(`    ${fromId} --> ${toId}`);
        }
    });

    if (nodeLines.length === 0 && edgeLines.length === 0) {
        return "";
    }

    return [
        `flowchart ${direction}`,
        ...nodeLines,
        ...edgeLines,
        "    classDef externalEntity fill:#f2f0ec,stroke:#1f1e1b,stroke-width:1.5px,color:#1f1e1b;",
        "    classDef processNode fill:#edf2f7,stroke:#26466d,stroke-width:1.5px,color:#1f1e1b;",
        "    classDef dataStore fill:#eff5f1,stroke:#2f5e48,stroke-width:1.5px,color:#1f1e1b;",
    ].join("\n");
}

function buildNormalizedEntry(
    levelNumber: number,
    rawValue: unknown,
    overrideDirection?: DFDDirection | null
): NormalizedDFDLevel | null {
    const levelInt = Math.max(0, Number(levelNumber) || 0);
    const key = `dfd_level_${levelInt}`;
    const exportKey = `dataFlowLevel${levelInt}`;

    if (typeof rawValue === "string") {
        const mermaidCode = sanitizeMermaidCode(rawValue);
        if (!mermaidCode) return null;
        return {
            level: levelInt,
            key,
            exportKey,
            title: defaultTitleForLevel(levelInt),
            parentProcessId: null,
            direction: normalizeDirection(overrideDirection, "LR"),
            nodes: [],
            flows: [],
            mermaidCode,
        };
    }

    if (!rawValue || typeof rawValue !== "object") return null;
    const obj = rawValue as DFDLevel;

    const nodes = Array.isArray(obj.nodes) ? obj.nodes : [];
    const fallbackDirection: DFDDirection = (levelInt === 0 || nodes.length <= 8) ? "LR" : "TB";
    const rawFlows = Array.isArray(obj.flows)
        ? obj.flows
        : (Array.isArray(obj.edges) ? obj.edges : []);
    const nodeIds = new Set(nodes.map((n) => String(n?.id ?? "").trim()).filter(Boolean));
    const normalizedFlows = rawFlows
        .filter((f): f is DFDFlow => Boolean(f && typeof f === "object"))
        .map((f) => {
            const from = String(f.from ?? f.source ?? "").trim();
            const to = String(f.to ?? f.target ?? "").trim();
            if (!from || !to) return null;
            return f.from === from && f.to === to ? f : { ...f, from, to };
        })
        .filter((f): f is DFDFlow => f !== null);
    const flows = nodeIds.size > 0
        ? normalizedFlows.filter((f) => f.from && f.to && nodeIds.has(f.from) && nodeIds.has(f.to))
        : normalizedFlows;

    const direction = normalizeDirection(
        overrideDirection || (typeof obj.direction === "string" ? obj.direction : undefined),
        fallbackDirection
    );
    const parentProcessId = obj.parentProcessId ? String(obj.parentProcessId).trim() : null;
    const title = defaultTitleForLevel(levelInt, parentProcessId, obj.title);

    const existingMermaid = sanitizeMermaidCode(obj.mermaidCode || obj.code || "");
    const shouldRecompile = Boolean(overrideDirection) || !existingMermaid;
    const mermaidCode = shouldRecompile && nodes.length > 0
        ? compileDfdLevelToMermaid({ ...obj, level: levelInt, nodes, flows }, { direction, levelNumber: levelInt })
        : (existingMermaid || (nodes.length > 0
            ? compileDfdLevelToMermaid({ ...obj, level: levelInt, nodes, flows }, { direction, levelNumber: levelInt })
            : ""));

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

export function normalizeDfdLevels(
    input: DFDInput | string | null | undefined,
    options: { direction?: DFDDirection | string | null } = {}
): NormalizedDFDLevel[] {
    if (!input) return [];

    const overrideDirection = options.direction
        ? normalizeDirection(options.direction, "LR")
        : null;

    if (typeof input === "string") {
        const entry = buildNormalizedEntry(0, input, overrideDirection);
        return entry ? [entry] : [];
    }

    if (typeof input !== "object") return [];

    const collected = new Map<number, NormalizedDFDLevel>();

    if (Array.isArray(input.levels)) {
        input.levels.forEach((item, idx) => {
            if (!item || typeof item !== "object") return;
            const lvl = Number.isFinite(Number(item.level)) ? Number(item.level) : idx;
            const entry = buildNormalizedEntry(lvl, item, overrideDirection);
            if (entry) {
                collected.set(lvl, entry);
            }
        });
    }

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

    if (collected.size === 0) {
        const rootCode = typeof input.mermaidCode === "string" && input.mermaidCode.trim()
            ? input.mermaidCode
            : (typeof input.code === "string" && input.code.trim() ? input.code : "");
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
