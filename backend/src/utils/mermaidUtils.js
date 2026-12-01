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
]);

const PROHIBITED_HEADER_RE = /^(?:C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|gitGraph)\b/i;

const KEY_TO_TYPE = {
    flowchartDiagram: 'flowchart',
    sequenceDiagram: 'sequenceDiagram',
    entityRelationshipDiagram: 'erDiagram',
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
];

function unwrapFencesAndControlChars(rawCode) {
    let code = String(rawCode || '').trim();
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

function detectDiagramKind(code, keyOrType = null) {
    const trimmed = String(code || '').trim();
    const firstNonComment = trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('%%')) || '';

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
    return KEY_TO_TYPE[keyOrType] || keyOrType || 'unknown';
}

/**
 * Deterministic zero-cost Mermaid v12 cleanup before rendering or LLM repair.
 */
export function sanitizeMermaidCode(rawCode, keyOrType = null) {
    let code = unwrapFencesAndControlChars(rawCode);
    if (!code) return '';

    const kind = detectDiagramKind(code, keyOrType);

    if (/^\s*graph(?:\s|;|$)/i.test(code)) {
        code = code.replace(/^(\s*)graph\b/i, '$1flowchart');
    }
    if (/^\s*stateDiagram\s*$/im.test(code) && !/^\s*stateDiagram-v2\b/im.test(code)) {
        code = code.replace(/^(\s*)stateDiagram\b(?!-v2)/im, '$1stateDiagram-v2');
    }

    if (kind === 'sequenceDiagram') {
        code = code
            .split(/\r?\n/)
            .filter((line) => !/^\s*(?:activate|deactivate)\s+/i.test(line))
            .map((line) => line
                .replace(/(->>|-->>|->|-->)[+-]/g, '$1')
                .replace(/^(\s*participant\s+[A-Za-z0-9_]+\s+as\s+)"([^"]+)"\s*$/i, '$1$2'))
            .join('\n')
            .trim();
    }

    if (kind === 'erDiagram') {
        code = code
            .split(/\r?\n/)
            .map((line) => {
                if (!line.includes('--') && !line.includes('..')) {
                    return line.replace(/\b(?:NOT\s+NULL|NN)\b/g, '').replace(/\s{2,}/g, ' ').trimEnd();
                }
                return line;
            })
            .join('\n')
            .trim();
    }

    return code;
}

/**
 * Validate Mermaid v12 syntax rules across canonical and extended diagram types.
 */
export function inspectDiagramSyntax(rawCode, keyOrType = null) {
    const trimmed = unwrapFencesAndControlChars(rawCode);
    if (!trimmed) return ['Diagram code is empty.'];

    const lines = trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('%%'));

    if (lines.length === 0) return ['Diagram contains only comments.'];

    const header = lines[0];
    if (PROHIBITED_HEADER_RE.test(header)) {
        return [`Unsupported or prohibited Mermaid diagram type "${header.split(/\s+/)[0]}".`];
    }

    const kind = detectDiagramKind(trimmed, keyOrType);
    const hasRecognizedHeader = KNOWN_HEADER_RES.some((re) => re.test(header));
    if (!hasRecognizedHeader) {
        return [`Unrecognized Mermaid diagram header "${header.slice(0, 40)}" in ${keyOrType || 'diagram'}.`];
    }
    if (lines.length < 2) {
        return [`Mermaid diagram "${keyOrType || kind}" has a header with no diagram body.`];
    }

    const issues = [];

    if (/^graph\b/i.test(header)) {
        issues.push(`Legacy "graph" prefix in ${keyOrType || 'flowchart'}; use "flowchart" instead.`);
    }

    if (kind === 'flowchart') {
        let subgraphDepth = 0;
        for (const line of lines.slice(1)) {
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
        if (/\b(?:activate|deactivate)\b/i.test(trimmed) || /(->>|-->>|->|-->)[+-]/.test(trimmed)) {
            issues.push('Sequence diagram contains forbidden activation markers (+/-/activate/deactivate).');
        }
        if (/^\s*participant\s+[A-Za-z0-9_]+\s+as\s+"[^"]+"/im.test(trimmed)) {
            issues.push('Sequence diagram quotes alias text after "as"; use unquoted alias names.');
        }
    }

    if (kind === 'erDiagram') {
        if (/\b(?:NN|NOT\s+NULL)\b/.test(trimmed)) {
            issues.push('ERD contains invalid "NN" or "NOT NULL" constraint (only PK, FK, UK are valid).');
        }
        if (trimmed.includes(' : ') && trimmed.includes('--') && trimmed.indexOf(' : ') < trimmed.indexOf('--')) {
            issues.push('ERD contains invalid colon placement inside relationship/attribute declaration.');
        }
        for (const line of lines.slice(1)) {
            if (line.includes('--')) {
                const colonIdx = line.indexOf(':');
                if (colonIdx !== -1) {
                    const labelPart = line.slice(colonIdx + 1).trim();
                    if (labelPart.includes(' ') && !/^".*"$/.test(labelPart)) {
                        issues.push('ERD relationship labels with spaces must be wrapped in double quotes.');
                        break;
                    }
                }
            }
        }
    }

    if (kind === 'stateDiagram-v2') {
        if (/^stateDiagram\s*$/i.test(header)) {
            issues.push('Use "stateDiagram-v2" instead of legacy "stateDiagram" header.');
        }
        let openBraces = 0;
        for (const line of lines.slice(1)) {
            openBraces += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
        }
        if (openBraces !== 0) {
            issues.push('State diagram has unbalanced composite-state "{ }" braces.');
        }
    }

    if (kind === 'classDiagram') {
        let openBraces = 0;
        for (const line of lines.slice(1)) {
            openBraces += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
        }
        if (openBraces !== 0) {
            issues.push('Class diagram has unbalanced class definition "{ }" braces.');
        }
    }

    return issues;
}

/**
 * Resolve diagram container uniformly across `appendices.analysisModels` and `diagrams.analysisModels`.
 */
export function extractAnalysisModels(srs) {
    if (!srs || typeof srs !== 'object') return null;
    if (srs.appendices?.analysisModels && typeof srs.appendices.analysisModels === 'object') {
        return srs.appendices.analysisModels;
    }
    if (srs.diagrams?.analysisModels && typeof srs.diagrams.analysisModels === 'object') {
        return srs.diagrams.analysisModels;
    }
    return null;
}
