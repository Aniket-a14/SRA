import { ALIGNMENT_CHECK_PROMPT } from '../utils/prompts.js';
import { analyzeText } from './aiService.js';
import { asAiSettings } from './providers/providerKeyService.js';
import { OUTPUT_TOKEN_LIMITS, TEMPERATURES } from '../utils/llmGenerationConfig.js';
import { stringifyForPrompt } from '../utils/promptCompaction.js';
import { sanitizePromptLabel, fillTemplate } from '../utils/promptSanitizer.js';
import { ALIGNMENT_CHECK_FAILED } from '../utils/layer3Status.js';
import { extractAnalysisModels, inspectDiagramSyntax } from '../utils/mermaidUtils.js';
import { normalizeDfdLevels } from '../utils/dfdMermaid.js';
import { briefIsUsable, extractBriefFacts, findUnsupportedTargets } from '../utils/briefSupport.js';

import { VERIFICATION_METHODS } from '../formats/schemaBuilder.js';

const AMBIGUOUS_WORDS = ['fast', 'easy', 'user-friendly', 'robust', 'scalable', 'seamless', 'efficient', 'quickly', 'simple', 'minimal'];
const AMBIGUITY_REGEX = new RegExp(`\\b(${AMBIGUOUS_WORDS.join('|')})\\b`, 'gi');
const MEASURE_REGEX = /\d+|%|ms|seconds?|minutes?|hours?|concurrent|uptime|response time|requests?\/s|tps|sla/i;
const VALID_VERIFICATION_SET = new Set(VERIFICATION_METHODS.map(m => m.toLowerCase()));

const targetText = (item) => (typeof item === 'string'
    ? item
    : (item && typeof item === 'object'
        ? [item.description, item.fitCriterion, item.rationale].filter((v) => typeof v === 'string').join(' ')
        : ''));

const runDeterministicChecks = (analysis = {}, spec = null, context = {}) => {
    let score = 100;
    const issues = [];
    const deterministicFindings = [];

    const addFinding = (targetSectionId, severity, code, issue, penalty = 0) => {
        issues.push(issue);
        deterministicFindings.push({ targetSectionId, severity, code, issue });
        score -= penalty;
    };

    const checkAmbiguity = (rawValue, location, targetSectionId) => {
        const text = typeof rawValue === 'string'
            ? rawValue
            : (rawValue && typeof rawValue === 'object' ? [rawValue.description, rawValue.rationale, rawValue.fitCriterion].filter(Boolean).join(' ') : '');
        if (!text) return;
        const matches = text.match(AMBIGUITY_REGEX);
        if (matches) {
            const uniqueMatches = [...new Set(matches.map(m => m.toLowerCase()))];
            addFinding(
                targetSectionId,
                'MINOR',
                'AMBIGUOUS_PHRASING',
                `Ambiguity in ${location}: Avoid words like "${uniqueMatches.join(', ')}". Be specific.`,
                5
            );
        }
    };

    // Numeric targets the stakeholder never gave. Needs the brief; without one the check is skipped.
    const briefFacts = briefIsUsable(context?.brief) ? extractBriefFacts(context.brief) : null;
    const unsupportedBySection = new Map();
    const checkTargets = (rawValue, location, targetSectionId) => {
        if (!briefFacts) return;
        const found = findUnsupportedTargets(targetText(rawValue), briefFacts);
        if (found.length === 0) return;
        if (!unsupportedBySection.has(targetSectionId)) unsupportedBySection.set(targetSectionId, []);
        unsupportedBySection.get(targetSectionId).push({ location, found });
    };

    // Duplicate requirement identifier guard across any format
    const seenIds = new Map();
    const recordReqId = (id, targetSectionId, location) => {
        const normalized = typeof id === 'string' ? id.trim() : '';
        if (!normalized) return;
        if (seenIds.has(normalized)) {
            addFinding(
                targetSectionId,
                'MAJOR',
                'DUP_REQ_ID',
                `Duplicate requirement identifier "${normalized}" found in ${location} (first seen in ${seenIds.get(normalized)}).`,
                10
            );
        } else {
            seenIds.set(normalized, location);
        }
    };

    const extractReqPrefix = extractRequirementPrefix;

    const inspectRequirementItem = (item, location, targetSectionId, model = 'ieee') => {
        if (typeof item === 'string') {
            const prefix = extractReqPrefix(item);
            if (prefix) recordReqId(prefix, targetSectionId, location);
            if (!hasRealRequirementText(item)) {
                addFinding(
                    targetSectionId,
                    'MAJOR',
                    'EMPTY_REQUIREMENT_TEXT',
                    `${location}: Requirement "${item.trim().slice(0, 40)}" has no specification prose (ID or placeholder only).`,
                    20
                );
                return;
            }
            checkAmbiguity(item, location, targetSectionId);
            checkTargets(item, location, targetSectionId);
            return;
        }
        if (item && typeof item === 'object') {
            if (item.id) recordReqId(item.id, targetSectionId, location);
            if (!hasRealRequirementText(item)) {
                const label = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : 'entry';
                addFinding(
                    targetSectionId,
                    'MAJOR',
                    'EMPTY_REQUIREMENT_TEXT',
                    `${location}: Requirement ${label} has no specification prose (ID or placeholder only).`,
                    20
                );
            }
            checkAmbiguity(item, location, targetSectionId);
            checkTargets(item, location, targetSectionId);
            if (model === 'iso-29148') {
                const method = String(item.verificationMethod || '').trim().toLowerCase();
                if (!method || !VALID_VERIFICATION_SET.has(method)) {
                    addFinding(
                        targetSectionId,
                        'MAJOR',
                        'MISSING_VERIFICATION_METHOD',
                        `${location}: ISO 29148 requirement is missing a valid verificationMethod (${VERIFICATION_METHODS.join(', ')}).`,
                        10
                    );
                }
            } else if (model === 'volere-shell') {
                const fit = String(item.fitCriterion || '').trim();
                if (!fit) {
                    addFinding(
                        targetSectionId,
                        'MAJOR',
                        'MISSING_FIT_CRITERION',
                        `${location}: Volere requirement is missing a measurable fitCriterion.`,
                        10
                    );
                }
            }
        }
    };

    const inspectFeatureCollection = (features, targetSectionId, model) => {
        if (!Array.isArray(features) || features.length === 0) {
            addFinding(targetSectionId, 'MAJOR', 'MISSING_SECTION', `${targetSectionId}: No functional features identified.`, 20);
            return;
        }
        features.forEach((feature, idx) => {
            const featureName = feature?.name || `Feature #${idx + 1}`;
            checkAmbiguity(feature?.description, `${featureName} Description`, targetSectionId);
            const reqs = feature?.functionalRequirements;
            if (!Array.isArray(reqs) || reqs.length === 0) {
                addFinding(targetSectionId, 'MAJOR', 'MISSING_FIELD', `${featureName}: No functional requirements listed.`, 15);
            } else {
                reqs.forEach((req, rIdx) => inspectRequirementItem(req, `${featureName} FR #${rIdx + 1}`, targetSectionId, model));
            }
        });
    };

    if (!spec || spec.legacyPipeline) {
        if (!analysis.introduction || !analysis.introduction.purpose) {
            addFinding('Shell', 'MAJOR', 'MISSING_FIELD', 'Introduction: Purpose is missing.', 15);
        }
        if (!analysis.overallDescription || !analysis.overallDescription.productFunctions || analysis.overallDescription.productFunctions.length === 0) {
            addFinding('Shell', 'MAJOR', 'MISSING_FIELD', 'Overall Description: Product Functions are missing.', 15);
        }

        if (analysis.systemFeatures && Array.isArray(analysis.systemFeatures)) {
            inspectFeatureCollection(analysis.systemFeatures, 'Features', 'ieee');
        } else {
            addFinding('Features', 'MAJOR', 'MISSING_SECTION', 'System Features section is missing or invalid.', 20);
        }

        if (analysis.nonFunctionalRequirements) {
            const nfrs = analysis.nonFunctionalRequirements;
            const checkNfrCategory = (categoryName, requirements) => {
                if (!Array.isArray(requirements)) return;
                requirements.forEach((req, idx) => {
                    const text = typeof req === 'string' ? req : String(req?.description || req?.fitCriterion || '');
                    if (categoryName === 'Performance' && !MEASURE_REGEX.test(text)) {
                        addFinding('Requirements', 'MAJOR', 'NOT_MEASURABLE', `NFR (${categoryName}) #${idx + 1} is not measurable. Add metrics (e.g., "load < 200ms").`, 10);
                    }
                    checkAmbiguity(req, `NFR (${categoryName}) #${idx + 1}`, 'Requirements');
                });
            };
            checkNfrCategory('Performance', nfrs.performanceRequirements);
            checkNfrCategory('Safety', nfrs.safetyRequirements);
            checkNfrCategory('Security', nfrs.securityRequirements);
            checkNfrCategory('Quality', nfrs.softwareQualityAttributes);
            for (const [category, entries] of Object.entries(nfrs)) {
                if (Array.isArray(entries)) entries.forEach((entry, idx) => checkTargets(entry, `NFR (${category}) #${idx + 1}`, 'Requirements'));
            }
        }
    } else if (Array.isArray(spec.sections)) {
        for (const section of spec.sections) {
            const val = analysis[section.id];
            const isEmpty = val === undefined || val === null
                || (Array.isArray(val) && val.length === 0)
                || (typeof val === 'string' && !val.trim());
            if (isEmpty && !section.appendix) {
                addFinding(section.id, 'MAJOR', 'MISSING_SECTION', `${section.title} (${section.id}) is empty or missing.`, 15);
                continue;
            }
            if (section.kind === 'feature-list') {
                inspectFeatureCollection(val, section.id, section.requirementModel || spec.requirementModel);
            } else if (section.kind === 'user-stories' && Array.isArray(val)) {
                val.forEach((story, idx) => {
                    if (story?.id) recordReqId(story.id, section.id, `User Story #${idx + 1}`);
                    if (!story?.role || !story?.action) {
                        addFinding(section.id, 'MAJOR', 'INVALID_USER_STORY', `User Story #${idx + 1} is missing role or action.`, 10);
                    }
                    if (!Array.isArray(story?.acceptanceCriteria) || story.acceptanceCriteria.length === 0) {
                        addFinding(section.id, 'MAJOR', 'MISSING_ACCEPTANCE_CRITERIA', `User Story #${idx + 1} has no testable acceptanceCriteria.`, 10);
                    }
                });
            } else if (section.kind === 'group' && val && typeof val === 'object') {
                for (const field of section.fields || []) {
                    const fieldVal = val[field.id];
                    if (field.kind === 'shell-list' && Array.isArray(fieldVal)) {
                        fieldVal.forEach((item, idx) => inspectRequirementItem(item, `${section.title}.${field.id} #${idx + 1}`, section.id, 'volere-shell'));
                    } else if (field.kind === 'list' && Array.isArray(fieldVal)) {
                        fieldVal.forEach((item, idx) => checkTargets(item, `${section.title}.${field.id} #${idx + 1}`, section.id));
                        if (/performance/i.test(field.id)) {
                            fieldVal.forEach((item, idx) => {
                                const txt = typeof item === 'string' ? item : String(item?.description || '');
                                if (!MEASURE_REGEX.test(txt)) {
                                    addFinding(section.id, 'MAJOR', 'NOT_MEASURABLE', `${section.title}.${field.id} #${idx + 1} lacks measurable targets.`, 10);
                                }
                            });
                        }
                    }
                }
            }
        }
    }

    // Universal diagram validation across fixed and dynamic diagrams
    const models = extractAnalysisModels(analysis);
    const diagSection = spec?.sections?.find((s) => s.kind === 'diagrams');
    const diagramSectionId = spec && !spec.legacyPipeline ? (diagSection?.id || 'appendices') : 'Appendices';
    if (models && typeof models === 'object') {
        for (const key of ['flowchartDiagram', 'sequenceDiagram', 'entityRelationshipDiagram']) {
            const code = typeof models[key] === 'string' ? models[key] : models[key]?.code;
            if (code) {
                for (const diagIssue of inspectDiagramSyntax(code, key)) {
                    addFinding(diagramSectionId, 'MAJOR', 'DIAGRAM_SYNTAX', diagIssue, 5);
                }
            }
        }
        if (models.dataFlowDiagram) {
            for (const lvl of normalizeDfdLevels(models.dataFlowDiagram)) {
                if (lvl.mermaidCode) {
                    for (const diagIssue of inspectDiagramSyntax(lvl.mermaidCode, 'flowchartDiagram')) {
                        addFinding(diagramSectionId, 'MAJOR', 'DIAGRAM_SYNTAX', `DFD Level ${lvl.level}: ${diagIssue}`, 5);
                    }
                }
            }
        }
        if (Array.isArray(models.additionalDiagrams)) {
            models.additionalDiagrams.forEach((diag, idx) => {
                if (typeof diag?.code === 'string') {
                    for (const diagIssue of inspectDiagramSyntax(diag.code, diag.type || `additional[${idx}]`)) {
                        addFinding(diagramSectionId, 'MAJOR', 'DIAGRAM_SYNTAX', diagIssue, 5);
                    }
                } else if (diag && typeof diag === 'object') {
                    addFinding(diagramSectionId, 'MAJOR', 'DIAGRAM_SYNTAX', `Dynamic diagram #${idx + 1} is missing Mermaid code.`, 5);
                }
            });
        }
    }

    // One finding per section, so repair is routed to the section that holds the invented target.
    for (const [sectionId, hits] of unsupportedBySection) {
        const listed = hits.slice(0, 4).map((h) => `${h.location}: ${h.found.join(', ')}`).join('; ');
        addFinding(
            sectionId,
            'MAJOR',
            'UNSUPPORTED_TARGET',
            `Numeric targets that are not in the stakeholder brief and are not marked as an assumption or TBD (${listed}${hits.length > 4 ? `; and ${hits.length - 4} more` : ''}). Remove them, or keep them and label each one "assumption, confirm with stakeholder" and list it under TBD.`,
            5
        );
    }

    score = Math.max(0, Math.min(100, score));
    return {
        score,
        issues,
        deterministicFindings,
        status: score >= 85 && deterministicFindings.every(f => f.severity !== 'MAJOR') ? 'PASSED' : 'NEEDS_WORK'
    };
};

/**
 * Lints requirements to calculate a quality score and identify issues across ALL SRS formats
 * (`ieee830`, `iso29148`, `volere`, `agile-prd`).
 *
 * @param {Object} analysis
 * @param {Object|null} semanticAudit - Optional semantic audit result from Critic / reflection loop.
 * @param {Object|null} spec - Optional format spec from `getFormat(formatId)`.
 * @param {{brief?: string}} [context] - Optional stakeholder brief; enables the unsupported-target check.
 * @returns {Object} { score: number, issues: string[], deterministicFindings?: Array, status?: string, ieeeCompliance?: object }
 */
export const lintRequirements = (analysis, semanticAudit = null, spec = null, context = {}) => {
    const det = runDeterministicChecks(analysis, spec, context);

    if (semanticAudit && !semanticAudit.skipped && Number(semanticAudit.overallScore) > 0) {
        const score = Math.round(semanticAudit.overallScore);
        const issues = [];
        if (semanticAudit.criticalIssues) {
            issues.push(...semanticAudit.criticalIssues.map(i => `[CRITICAL] ${i}`));
        }
        return {
            score,
            issues,
            deterministicFindings: det.deterministicFindings,
            status: semanticAudit.status || (score >= 85 ? 'PASSED' : 'NEEDS_WORK'),
            ieeeCompliance: semanticAudit.ieeeCompliance || { status: "UNKNOWN" }
        };
    }

    if (semanticAudit?.skipped) {
        return {
            score: det.score,
            issues: det.issues,
            deterministicFindings: det.deterministicFindings,
            status: 'SKIPPED',
            ieeeCompliance: semanticAudit.ieeeCompliance || { status: "UNKNOWN" }
        };
    }

    return det;
};

/** Layer-3 alignment check. Runs on the user's own key (`providerConfig`). */
export const checkAlignment = async (originalInput, validationContext, srsOutput, providerConfig) => {
    // Construct task-specific prompt (system prompt).
    //
    // Only short, sanitized labels are interpolated here. The raw stakeholder text used to be
    // templated in as `{{rawInput}}`, which handed anything the user typed system-level
    // authority — it now travels in the user turn below, where it is data rather than
    // instruction (the same split the SRS content already used).
    let systemPrompt = ALIGNMENT_CHECK_PROMPT;
    for (const [token, value] of [
        ['{{projectName}}', sanitizePromptLabel(originalInput.projectName) || "Unknown"],
        ['{{domain}}', sanitizePromptLabel(validationContext.domain) || "General Software"],
        ['{{purpose}}', sanitizePromptLabel(validationContext.purpose) || "Not Specified"],
        ['{{srsContent}}', 'The generated SRS content is provided in the user input.'],
    ]) {
        systemPrompt = fillTemplate(systemPrompt, token, value);
    }

    // Pass the raw input as the message text
    const text = "LAYER 1 RAW INPUT:\n" +
        (originalInput.rawText || "N/A").slice(0, 5000) +
        "\n\nSRS CONTENT FOR VERIFICATION:\n" +
        stringifyForPrompt(srsOutput, 15000);

    // Call AI
    const response = await analyzeText(text, {
        ...asAiSettings(providerConfig),
        systemPrompt: systemPrompt,
        temperature: TEMPERATURES.logic,
        maxOutputTokens: OUTPUT_TOKEN_LIMITS.smallJson
    });

    if (!response || response.success === false || !response.srs) {
        // A check that did not run is not a pass. This used to return ALIGNED, so a provider
        // outage or a malformed reply was reported to the user as a verified alignment.
        logger.warn({ msg: 'Layer 3 alignment check did not complete', error: response?.error });
        return { status: ALIGNMENT_CHECK_FAILED, mismatches: [], reason: response?.error || 'No structured response' };
    }

    return response.srs;
};

import {
    extractRequirementPrefix,
    stripRequirementPrefix,
    hasRealRequirementText,
    countFeatureEmptyRequirements,
    findFeaturesFailingRequirementText
} from '../utils/requirementText.js';
import { stripInternalAnalysisMetadata, buildQualityOutcome } from './qualityOutcome.js';

export {
    extractRequirementPrefix,
    stripRequirementPrefix,
    hasRealRequirementText,
    countFeatureEmptyRequirements,
    findFeaturesFailingRequirementText,
    stripInternalAnalysisMetadata,
    buildQualityOutcome
};

import prisma from '../config/prisma.js';
import logger from '../config/logger.js';

const SIX_CS = ['clarity', 'completeness', 'conciseness', 'consistency', 'correctness', 'context'];
const finiteOrNull = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
};

/**
 * Persist one completed run's 6Cs audit and RAG faithfulness, so quality can be tracked per
 * prompt version and per provider/model over time. Called once per successful analysis.
 *
 * Records only what was measured. The columns are NOT NULL, and this used to fill any
 * missing score with 85 (`Number(x) || 85`, which also turned a real 0 into 85). Now an
 * audit that was skipped or lacks any of the six scores writes no row at all, and a 0 is
 * stored as 0. Best-effort: a failure is logged and never affects the analysis.
 *
 * @returns {Promise<object|null>} the created row, or null when nothing was recorded
 */
export const recordQualityMetric = async ({
    analysisId,
    userId,
    version,
    promptVersion,
    modelProvider,
    modelName,
    audit,
    ragFaithfulness = null
}) => {
    if (!analysisId || !userId || !promptVersion || !modelProvider || !modelName) return null;

    const overallScore = finiteOrNull(audit?.overallScore);
    const scores = Object.fromEntries(SIX_CS.map((dim) => [dim, finiteOrNull(audit?.scores?.[dim])]));
    const missing = SIX_CS.filter((dim) => scores[dim] === null);
    if (!audit || audit.skipped || overallScore === null || missing.length > 0) {
        logger.info({
            msg: 'Quality metric not recorded: audit incomplete',
            analysisId,
            skipped: Boolean(audit?.skipped),
            missing: overallScore === null ? ['overallScore', ...missing] : missing
        });
        return null;
    }

    try {
        return await prisma.qualityMetricRecord.create({
            data: {
                analysisId,
                userId,
                version: Number(version) || 1,
                promptVersion: String(promptVersion),
                modelProvider: String(modelProvider),
                modelName: String(modelName),
                overallScore,
                ...scores,
                ragFaithfulness: finiteOrNull(ragFaithfulness)
            }
        });
    } catch (err) {
        logger.warn({ msg: 'Failed to record quality metric', analysisId, error: err.message });
        return null;
    }
};
