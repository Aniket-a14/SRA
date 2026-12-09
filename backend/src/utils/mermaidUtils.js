export const ALLOWED_MERMAID_TYPES = Object.freeze([
    'flowchart',
    'sequenceDiagram',
    'erDiagram',
    'stateDiagram-v2',
    'classDiagram',
    'journey',
    'gantt',
    'mindmap',
    'timeline',
    'quadrantChart',
    'requirementDiagram',
    'C4Context',
    'C4Container',
    'C4Component',
    'C4Dynamic',
    'C4Deployment',
    'gitGraph',
    'pie',
    'architecture-beta',
    'block-beta',
]);

const KEY_TO_TYPE = {
    flowchartDiagram: 'flowchart',
    sequenceDiagram: 'sequenceDiagram',
    entityRelationshipDiagram: 'erDiagram',
    flowchart: 'flowchart',
};

const KNOWN_HEADER_RES = [
    /^flowchart\b/i,
    /^graph\b/i,
    /^sequenceDiagram\b/i,
    /^erDiagram\b/i,
    /^stateDiagram(?:-v2)?\b/i,
    /^classDiagram(?:-v2)?\b/i,
    /^journey\b/i,
    /^gantt\b/i,
    /^mindmap\b/i,
    /^timeline\b/i,
    /^quadrantChart\b/i,
    /^requirementDiagram\b/i,
    /^C4Context\b/i,
    /^C4Container\b/i,
    /^C4Component\b/i,
    /^C4Dynamic\b/i,
    /^C4Deployment\b/i,
    /^gitGraph\b/i,
    /^pie\b/i,
    /^architecture-beta\b/i,
    /^block-beta\b/i,
];

const HEADER_CANONICAL_CASE = [
    [/^sequenceDiagram\b/i, 'sequenceDiagram'],
    [/^erDiagram\b/i, 'erDiagram'],
    [/^classDiagram-v2\b/i, 'classDiagram-v2'],
    [/^classDiagram\b/i, 'classDiagram'],
    [/^quadrantChart\b/i, 'quadrantChart'],
    [/^requirementDiagram\b/i, 'requirementDiagram'],
    [/^C4Context\b/i, 'C4Context'],
    [/^C4Container\b/i, 'C4Container'],
    [/^C4Component\b/i, 'C4Component'],
    [/^C4Dynamic\b/i, 'C4Dynamic'],
    [/^C4Deployment\b/i, 'C4Deployment'],
    [/^gitGraph\b/i, 'gitGraph'],
    [/^architecture-beta\b/i, 'architecture-beta'],
    [/^block-beta\b/i, 'block-beta'],
    [/^journey\b/i, 'journey'],
    [/^gantt\b/i, 'gantt'],
    [/^mindmap\b/i, 'mindmap'],
    [/^timeline\b/i, 'timeline'],
    [/^pie\b/i, 'pie'],
];

function unwrapFencesAndControlChars(rawCode) {
    let code = String(rawCode || '').replace(/\r\n?/g, '\n').trim();
    if (code.startsWith('```')) {
        const firstNl = code.indexOf('\n');
        if (firstNl !== -1 && /^```(?:mermaid)?$/i.test(code.slice(0, firstNl).trim())) {
            const trimmedEnd = code.trimEnd();
            if (trimmedEnd.endsWith('```') && trimmedEnd.length > firstNl + 3) {
                code = trimmedEnd.slice(firstNl + 1, -3).trim();
            } else {
                code = code.slice(firstNl + 1).trim();
            }
        } else {
            code = code.replace(/^```(?:mermaid)?[ \t]*/i, '').trim();
            if (code.endsWith('```')) code = code.slice(0, -3).trim();
        }
    } else if (code.endsWith('```')) {
        code = code.slice(0, -3).trim();
    }

    if (!code.includes('\n') && code.includes('\\n')) {
        code = code.replace(/\\n/g, '\n');
    }

    // eslint-disable-next-line no-control-regex
    return code.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

/**
 * Strip unquoted trailing `%%` comments and multi-line `%%{...}%%` directives,
 * preserving line order so header/body inspection never trips on directive JSON.
 */
function stripTrailingComment(input) {
    const line = String(input);
    let inDouble = false;
    let inSingle = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        const prev = i > 0 ? line[i - 1] : '';
        if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
        else if (ch === '\'' && !inDouble && prev !== '\\') inSingle = !inSingle;
        else if (ch === '%' && line[i + 1] === '%' && !inDouble && !inSingle) {
            return line.slice(0, i);
        }
    }
    return line;
}

function splitSemicolonsOutsideQuotes(input) {
    const line = String(input);
    const parts = [];
    let start = 0;
    let inDouble = false;
    let inSingle = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        const prev = i > 0 ? line[i - 1] : '';
        if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
        else if (ch === '\'' && !inDouble && prev !== '\\') inSingle = !inSingle;
        else if (ch === ';' && !inDouble && !inSingle) {
            const seg = line.slice(start, i).trim();
            if (seg) parts.push(seg);
            start = i + 1;
        }
    }
    const tail = line.slice(start).trim();
    if (tail) parts.push(tail);
    return parts;
}

function extractLogicalLines(code) {
    const rawLines = String(code || '').split(/\r?\n/);
    const logical = [];
    let inDirective = false;

    for (const rawLine of rawLines) {
        let line = rawLine.trim();
        if (!line) continue;

        if (inDirective) {
            const endIdx = line.indexOf('}%%');
            if (endIdx !== -1) {
                inDirective = false;
                line = line.slice(endIdx + 3).trim();
                if (!line) continue;
            } else {
                continue;
            }
        }

        while (line.startsWith('%%{')) {
            const endIdx = line.indexOf('}%%', 3);
            if (endIdx !== -1) {
                line = line.slice(endIdx + 3).trim();
            } else {
                inDirective = true;
                line = '';
                break;
            }
        }
        if (!line || line.startsWith('%%')) continue;

        const uncommented = stripTrailingComment(line).trim();
        if (!uncommented) continue;

        const statements = splitSemicolonsOutsideQuotes(uncommented);
        for (const stmt of statements) {
            if (stmt) logical.push(stmt);
        }
    }

    return logical;
}

function countBraceDelta(input) {
    const line = String(input);
    let delta = 0;
    let inDouble = false;
    let inSingle = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        const prev = i > 0 ? line[i - 1] : '';
        if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
        else if (ch === '\'' && !inDouble && prev !== '\\') inSingle = !inSingle;
        else if (!inDouble && !inSingle) {
            if (ch === '{') delta++;
            else if (ch === '}') delta--;
        }
    }
    return delta;
}

export function detectDiagramKind(code, keyOrType = null) {
    const firstNonComment = extractLogicalLines(code)[0] || '';

    if (/^(?:flowchart|graph)\b/i.test(firstNonComment)) return 'flowchart';
    if (/^sequenceDiagram\b/i.test(firstNonComment)) return 'sequenceDiagram';
    if (/^erDiagram\b/i.test(firstNonComment)) return 'erDiagram';
    if (/^stateDiagram(?:-v2)?\b/i.test(firstNonComment)) return 'stateDiagram-v2';
    if (/^classDiagram(?:-v2)?\b/i.test(firstNonComment)) return 'classDiagram';
    if (/^journey\b/i.test(firstNonComment)) return 'journey';
    if (/^gantt\b/i.test(firstNonComment)) return 'gantt';
    if (/^mindmap\b/i.test(firstNonComment)) return 'mindmap';
    if (/^timeline\b/i.test(firstNonComment)) return 'timeline';
    if (/^quadrantChart\b/i.test(firstNonComment)) return 'quadrantChart';
    if (/^requirementDiagram\b/i.test(firstNonComment)) return 'requirementDiagram';
    if (/^C4Context\b/i.test(firstNonComment)) return 'C4Context';
    if (/^C4Container\b/i.test(firstNonComment)) return 'C4Container';
    if (/^C4Component\b/i.test(firstNonComment)) return 'C4Component';
    if (/^C4Dynamic\b/i.test(firstNonComment)) return 'C4Dynamic';
    if (/^C4Deployment\b/i.test(firstNonComment)) return 'C4Deployment';
    if (/^gitGraph\b/i.test(firstNonComment)) return 'gitGraph';
    if (/^pie\b/i.test(firstNonComment)) return 'pie';
    if (/^architecture-beta\b/i.test(firstNonComment)) return 'architecture-beta';
    if (/^block-beta\b/i.test(firstNonComment)) return 'block-beta';
    return KEY_TO_TYPE[keyOrType] || keyOrType || 'unknown';
}

function normalizeHeaderLine(code) {
    const rawLines = code.split(/\r?\n/);
    let inDirective = false;

    for (let i = 0; i < rawLines.length; i++) {
        const line = rawLines[i];
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (inDirective) {
            if (trimmed.includes('}%%')) inDirective = false;
            continue;
        }
        if (trimmed.startsWith('%%{') && !trimmed.includes('}%%')) {
            inDirective = true;
            continue;
        }
        if (trimmed.startsWith('%%')) continue;

        if (/^\s*graph(?:\s|;|$)/i.test(line)) {
            rawLines[i] = line.replace(/^(\s*)graph\b/i, '$1flowchart');
        } else if (/^\s*stateDiagram\s*(?:;|$)/i.test(line) && !/^\s*stateDiagram-v2\b/i.test(line)) {
            rawLines[i] = line.replace(/^(\s*)stateDiagram\b(?!-v2)/i, '$1stateDiagram-v2');
        } else {
            for (const [re, canonical] of HEADER_CANONICAL_CASE) {
                if (re.test(trimmed)) {
                    rawLines[i] = line.replace(
                        new RegExp(`^(\\s*)${canonical.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\b`, 'i'),
                        `$1${canonical}`
                    );
                    break;
                }
            }
        }
        break;
    }

    return rawLines.join('\n');
}

function stripUnquotedErConstraints(line) {
    // Preserve quoted column comments (e.g. `"NOT NULL"`) while stripping unquoted NN / NOT NULL.
    return line.replace(/"[^"]*"|\b(?:NOT\s+NULL|NN)\b/gi, (match) => (
        match.startsWith('"') ? match : ''
    )).replace(/\s*,\s*(?=,|$)/g, '').replace(/,\s*(".*")$/, ' $1').replace(/\s{2,}/g, ' ').trimEnd();
}

/**
 * Deterministic zero-cost Mermaid v12 cleanup before rendering or LLM repair.
 */
export function sanitizeMermaidCode(rawCode, keyOrType = null) {
    let code = unwrapFencesAndControlChars(rawCode);
    if (!code) return '';

    const kind = detectDiagramKind(code, keyOrType);
    code = normalizeHeaderLine(code);

    if (kind === 'sequenceDiagram') {
        code = code
            .split(/\r?\n/)
            .filter((line) => !/^\s*(?:activate|deactivate)\s+/i.test(line))
            .map((line) => line
                .replace(/(->>|-->>|->|-->)[+-]/g, '$1')
                .replace(/^(\s*(?:participant|actor)\s+[A-Za-z0-9_]+\s+as\s+)"([^"]+)"(\s*(?:%%.*)?)$/i, '$1$2$3'))
            .join('\n')
            .trim();
    }

    if (kind === 'erDiagram') {
        code = code
            .split(/\r?\n/)
            .map((line) => {
                const uncommented = stripTrailingComment(line);
                if (!uncommented.includes('--') && !uncommented.includes('..')) {
                    return stripUnquotedErConstraints(line);
                }
                return line;
            })
            .join('\n')
            .trim();
    }

    if (kind === 'requirementDiagram') {
        code = code
            .split(/\r?\n/)
            .map((line) => line.replace(/^(\s*id\s*:\s*)([A-Za-z0-9_.-]*-[A-Za-z0-9_.-]+)(\s*(?:%%.*)?)$/i, '$1"$2"$3'))
            .join('\n')
            .trim();
    }

    return code;
}

const ER_RELATION_RE = /(?:\|\||\|o|o\||\}o|\{o|o\{|\}\||\{\||--|\.\.)/;

/**
 * Validate Mermaid v12 syntax rules across all supported Mermaid 12.4 diagram types.
 */
export function inspectDiagramSyntax(rawCode, keyOrType = null) {
    const trimmed = unwrapFencesAndControlChars(rawCode);
    if (!trimmed) return ['Diagram code is empty.'];

    const lines = extractLogicalLines(trimmed);
    if (lines.length === 0) return ['Diagram contains only comments or directives.'];

    const header = lines[0];
    const kind = detectDiagramKind(trimmed, keyOrType);
    const hasRecognizedHeader = KNOWN_HEADER_RES.some((re) => re.test(header));
    if (!hasRecognizedHeader) {
        return [`Unrecognized Mermaid diagram header "${header.slice(0, 40)}" in ${keyOrType || 'diagram'}.`];
    }
    if (lines.length < 2) {
        return [`Mermaid diagram "${keyOrType || kind}" has a header with no diagram body.`];
    }

    const bodyLines = lines.slice(1);
    const issues = [];

    if (/^graph\b/i.test(header)) {
        issues.push(`Legacy "graph" prefix in ${keyOrType || 'flowchart'}; use "flowchart" instead.`);
    }

    if (kind === 'flowchart') {
        let subgraphDepth = 0;
        for (const line of bodyLines) {
            if (/^subgraph\b/i.test(line)) subgraphDepth++;
            else if (line === 'end') subgraphDepth--;
            if (subgraphDepth < 0) {
                issues.push('Flowchart has unmatched "end" keyword without an opening "subgraph".');
                break;
            }
            if (/^(?:end|subgraph|class)\s*(?:\[|\(|\{)/i.test(line)) {
                issues.push('Flowchart uses reserved keyword ("end", "subgraph", or "class") as a node ID.');
            }
        }
        if (subgraphDepth > 0) {
            issues.push(`Flowchart has ${subgraphDepth} unclosed subgraph block(s) missing "end".`);
        }
    }

    if (kind === 'sequenceDiagram') {
        const hasActivationLine = bodyLines.some((l) => /^\s*(?:activate|deactivate)\s+/i.test(l));
        const hasArrowModifier = bodyLines.some((l) => /(->>|-->>|->|-->)[+-]/.test(l));
        if (hasActivationLine || hasArrowModifier) {
            issues.push('Sequence diagram contains forbidden activation markers (+/-/activate/deactivate).');
        }
        if (bodyLines.some((l) => /^(?:participant|actor)\s+[A-Za-z0-9_]+\s+as\s+"[^"]+"/i.test(l))) {
            issues.push('Sequence diagram quotes alias text after "as"; use unquoted alias names.');
        }
    }

    if (kind === 'erDiagram') {
        let openBraces = 0;
        for (const line of bodyLines) {
            const isRel = ER_RELATION_RE.test(line) && (line.includes('--') || line.includes('..'));
            if (isRel) {
                const colonIdx = line.indexOf(':');
                if (colonIdx !== -1) {
                    const labelPart = line.slice(colonIdx + 1).trim();
                    if (labelPart && labelPart.includes(' ') && !/^".*"$/.test(labelPart)) {
                        issues.push('ERD relationship labels with spaces must be wrapped in double quotes.');
                        break;
                    }
                }
            } else {
                openBraces += countBraceDelta(line);
                if (line !== '{' && line !== '}') {
                    const unquoted = line.replace(/"[^"]*"/g, '');
                    if (/\b(?:NN|NOT\s+NULL)\b/i.test(unquoted)) {
                        issues.push('ERD contains invalid "NN" or "NOT NULL" constraint (only PK, FK, UK are valid).');
                        break;
                    }
                    if (unquoted.includes(' : ')) {
                        issues.push('ERD contains invalid colon placement inside attribute declaration.');
                        break;
                    }
                }
            }
        }
        if (openBraces !== 0) {
            issues.push('ERD has unbalanced entity block "{ }" braces.');
        }
    }

    if (kind === 'stateDiagram-v2') {
        if (/^stateDiagram\s*$/i.test(header)) {
            issues.push('Use "stateDiagram-v2" instead of legacy "stateDiagram" header.');
        }
        const openBraces = bodyLines.reduce((acc, line) => acc + countBraceDelta(line), 0);
        if (openBraces !== 0) {
            issues.push('State diagram has unbalanced composite-state "{ }" braces.');
        }
    }

    if (kind === 'classDiagram') {
        const openBraces = bodyLines.reduce((acc, line) => acc + countBraceDelta(line), 0);
        if (openBraces !== 0) {
            issues.push('Class diagram has unbalanced class definition "{ }" braces.');
        }
    }

    if (kind === 'requirementDiagram') {
        const openBraces = bodyLines.reduce((acc, line) => acc + countBraceDelta(line), 0);
        if (openBraces !== 0) {
            issues.push('Requirement diagram has unbalanced "{ }" braces.');
        }
        if (bodyLines.some((l) => /^id\s*:\s*[A-Za-z0-9_.-]*-[A-Za-z0-9_.-]+\s*$/i.test(l))) {
            issues.push('Requirement diagram "id:" containing hyphens must be wrapped in quotes.');
        }
    }

    if (/^C4(?:Context|Container|Component|Dynamic|Deployment)$/i.test(kind)) {
        const openBraces = bodyLines.reduce((acc, line) => acc + countBraceDelta(line), 0);
        if (openBraces !== 0) {
            issues.push(`${kind} diagram has unbalanced Boundary "{ }" braces.`);
        }
        if (bodyLines.some((l) => l.includes('-->') && !/Rel\b/i.test(l))) {
            issues.push(`${kind} diagram must use Rel(...) / BiRel(...) calls instead of flowchart arrows.`);
        }
    }

    if (kind === 'gitGraph') {
        if (bodyLines.some((l) => l.includes('-->'))) {
            issues.push('gitGraph diagram must use commit/branch/checkout/merge commands instead of flowchart arrows.');
        }
    }

    if (kind === 'gantt') {
        const hasTaskOrSection = bodyLines.some(
            (l) => /^section\b/i.test(l) || (!/^(?:title|dateFormat|axisFormat|excludes|includes|todayMarker|tickInterval|weekday|topAxis)\b/i.test(l) && l.includes(':'))
        );
        if (!hasTaskOrSection) {
            issues.push('Gantt diagram must define at least one section or task entry.');
        }
    }

    if (kind === 'journey') {
        if (!bodyLines.some((l) => /^section\b/i.test(l) || l.includes(':'))) {
            issues.push('User journey diagram must contain at least one section or scored task ("Task: 5: Actor").');
        }
    }

    if (kind === 'quadrantChart') {
        if (!bodyLines.some((l) => /:\s*\[[^\]]+\]/.test(l) || /^(?:x-axis|y-axis|quadrant-[1-4])\b/i.test(l))) {
            issues.push('Quadrant chart must define axes, quadrants, or plotted items ("Item: [0.4, 0.8]").');
        }
    }

    if (kind === 'pie') {
        if (!bodyLines.some((l) => /^"[^"]+"\s*:\s*\d+(?:\.\d+)?$/.test(l))) {
            issues.push('Pie chart must contain at least one `"Label" : value` slice.');
        }
    }

    return issues;
}

/**
 * Resolve diagram container uniformly across `appendices.analysisModels`, `diagrams.analysisModels`,
 * or any dynamic section containing `.analysisModels`.
 */
export function extractAnalysisModels(srs) {
    if (!srs || typeof srs !== 'object') return null;
    if (srs.appendices?.analysisModels && typeof srs.appendices.analysisModels === 'object') {
        return srs.appendices.analysisModels;
    }
    if (srs.diagrams?.analysisModels && typeof srs.diagrams.analysisModels === 'object') {
        return srs.diagrams.analysisModels;
    }
    if (srs.analysisModels && typeof srs.analysisModels === 'object') {
        return srs.analysisModels;
    }
    for (const val of Object.values(srs)) {
        if (val && typeof val === 'object' && !Array.isArray(val) && val.analysisModels && typeof val.analysisModels === 'object') {
            return val.analysisModels;
        }
    }
    return null;
}
