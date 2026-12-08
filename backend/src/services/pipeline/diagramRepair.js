import logger from '../../config/logger.js';
import { repairDiagram } from '../aiService.js';
import {
    ALLOWED_MERMAID_TYPES,
    sanitizeMermaidCode,
    inspectDiagramSyntax,
    extractAnalysisModels
} from '../../utils/mermaidUtils.js';
import { attachMermaidToDfd, normalizeDfdLevels } from '../../utils/dfdMermaid.js';

export {
    ALLOWED_MERMAID_TYPES,
    sanitizeMermaidCode,
    inspectDiagramSyntax,
    extractAnalysisModels
};

/**
 * Deterministic normalization + targeted AI self-repair for all Mermaid diagrams in an SRS draft,
 * run BEFORE the reflection loop scores the draft. Applies zero-cost deterministic fixes first so
 * minor syntax slips (`graph` prefix, stray sequence activations, `NN` ERD markers) do not waste
 * an LLM call; calls `repairDiagram()` only if structural syntax defects still remain.
 *
 * @param {object} srs - assembled SRS draft (mutated in place)
 * @param {object} settings - prompt/model settings forwarded to repairDiagram
 */
export async function validateAndAutoRepairDiagrams(srs, settings, { completed = [], onCompleted } = {}) {
    const models = extractAnalysisModels(srs);
    if (!models) return;

    const saved = new Set(completed);
    const markCompleted = async (position) => {
        saved.add(position);
        await onCompleted?.([...saved]);
    };

    const repairSlot = async ({ position, label, typeHint, rawCode, assign }) => {
        if (saved.has(position)) return;
        const original = typeof rawCode === 'string' ? rawCode.trim() : '';
        if (!original) return;

        const sanitized = sanitizeMermaidCode(original, typeHint);
        if (sanitized && sanitized !== original) {
            assign(sanitized);
        }

        const remainingIssues = inspectDiagramSyntax(sanitized || original, typeHint);
        if (remainingIssues.length === 0) {
            if (sanitized !== original) {
                logger.info(`[Diagram Repair] Deterministically fixed ${label} without LLM call.`);
                await markCompleted(position);
            }
            return;
        }

        const errorSummary = remainingIssues.join(' ');
        logger.info(`[Diagram Repair] Auto-repairing ${label} via AI due to: ${errorSummary}`);
        try {
            let candidate = sanitized || original;
            let bestCode = candidate;
            let bestIssues = remainingIssues;

            for (let attempt = 0; attempt < 2; attempt++) {
                const errMsg = bestIssues.join(' ');
                const repaired = await repairDiagram(bestCode, errMsg, settings);
                if (!repaired) break;

                const cleaned = sanitizeMermaidCode(repaired, typeHint) || repaired.trim();
                const postIssues = inspectDiagramSyntax(cleaned, typeHint);
                if (postIssues.length <= bestIssues.length) {
                    bestCode = cleaned;
                    bestIssues = postIssues;
                }
                if (postIssues.length === 0) break;
                logger.info(`[Diagram Repair] Retry ${attempt + 1} for ${label} still found issues: ${postIssues.join(' ')}`);
            }

            if (bestCode !== (sanitized || original) || bestIssues.length === 0) {
                assign(bestCode);
                if (bestIssues.length === 0) {
                    await markCompleted(position);
                }
            }
        } catch (err) {
            if (err.invocationDeadline) throw err;
            logger.warn(`[Diagram Repair] Repair failed for ${label}: ${err.message}`);
        }
    };

    const canonicalSlots = [
        { key: 'flowchartDiagram', name: 'Flowchart', typeHint: 'flowchartDiagram' },
        { key: 'sequenceDiagram', name: 'Sequence Diagram', typeHint: 'sequenceDiagram' },
        { key: 'entityRelationshipDiagram', name: 'Entity Relationship Diagram', typeHint: 'entityRelationshipDiagram' }
    ];

    for (const { key, name, typeHint } of canonicalSlots) {
        const entry = models[key];
        const rawCode = typeof entry === 'string' ? entry : entry?.code;
        if (typeof rawCode !== 'string' || !rawCode.trim()) continue;

        await repairSlot({
            position: `fixed:${key}`,
            label: name,
            typeHint,
            rawCode,
            assign: (nextCode) => {
                if (typeof models[key] === 'string') models[key] = nextCode;
                else models[key].code = nextCode;
            }
        });
    }

    if (models.dataFlowDiagram && typeof models.dataFlowDiagram === 'object') {
        models.dataFlowDiagram = attachMermaidToDfd(models.dataFlowDiagram);
        for (const lvl of normalizeDfdLevels(models.dataFlowDiagram)) {
            if (!lvl.mermaidCode) continue;
            await repairSlot({
                position: `dfd:level:${lvl.level}`,
                label: `Data Flow Diagram (Level ${lvl.level})`,
                typeHint: 'flowchartDiagram',
                rawCode: lvl.mermaidCode,
                assign: (nextCode) => {
                    const levelObj = Array.isArray(models.dataFlowDiagram.levels)
                        ? models.dataFlowDiagram.levels.find((item) => Number(item?.level) === lvl.level)
                        : null;
                    if (levelObj) levelObj.mermaidCode = nextCode;
                    const keyed = models.dataFlowDiagram[`dfd_level_${lvl.level}`];
                    if (keyed && typeof keyed === 'object') keyed.mermaidCode = nextCode;
                    if (`level${lvl.level}` in models.dataFlowDiagram || !levelObj) {
                        models.dataFlowDiagram[`level${lvl.level}`] = nextCode;
                    }
                }
            });
        }
    } else if (typeof models.dataFlowDiagram === 'string' && models.dataFlowDiagram.trim()) {
        await repairSlot({
            position: 'fixed:dataFlowDiagram',
            label: 'Data Flow Diagram',
            typeHint: 'flowchartDiagram',
            rawCode: models.dataFlowDiagram,
            assign: (nextCode) => {
                models.dataFlowDiagram = nextCode;
            }
        });
    }

    if (Array.isArray(models.additionalDiagrams)) {
        for (const [index, diagram] of models.additionalDiagrams.entries()) {
            if (!diagram || typeof diagram.code !== 'string' || !diagram.code.trim()) continue;
            await repairSlot({
                position: `extra:${index}`,
                label: diagram.title || diagram.type || `additional diagram #${index + 1}`,
                typeHint: diagram.type || `additional[${index}]`,
                rawCode: diagram.code,
                assign: (nextCode) => {
                    diagram.code = nextCode;
                }
            });
        }
    }
}
