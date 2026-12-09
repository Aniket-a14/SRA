import logger from '../../config/logger.js';
import { lookupRefinement, storeRefinement } from '../knowledge/semanticPipelineCache.js';
import { normalizeFormatDoc } from '../../formats/normalize.js';
import { compactFormatPriorSections } from '../../utils/promptCompaction.js';
import { attachMermaidToDfd, normalizeDfdLevels } from '../../utils/dfdMermaid.js';
import { countFeatureEmptyRequirements } from '../../utils/requirementText.js';

export const MAX_LOOPS = 2;
export const QUALITY_THRESHOLD = 85;
export const EXCEPTIONAL_SCORE = 98;
const MAX_REPAIRS_PER_PASS = 3;

/**
 * Put the Critic's overall score back on the 0-100 scale the gate below compares against.
 */
export const normalizeScore = (raw, subScores = null) => {
    const score = Number(raw);
    if (!Number.isFinite(score) || score <= 0) return null;

    const observed = Object.values(subScores || {})
        .map(Number)
        .filter(n => Number.isFinite(n) && n > 0);
    const corroborates = (ceiling) => observed.length >= 3 && observed.every(n => n <= ceiling);

    if (score <= 1) return observed.some(n => n > 1) ? score : score * 100;
    if (score < 10 && !Number.isInteger(score)) return score * 10;
    if (score <= 10) return corroborates(10) ? score * 10 : score;
    return score;
};

const FIXED_DIAGRAMS = ['flowchartDiagram', 'sequenceDiagram', 'entityRelationshipDiagram'];

const mergeDfdModels = (beforeDfd, afterDfd) => {
    const beforeLevels = normalizeDfdLevels(beforeDfd);
    const afterLevels = normalizeDfdLevels(afterDfd);
    if (afterLevels.length === 0) return beforeDfd;
    if (beforeLevels.length === 0 || typeof beforeDfd !== 'object' || typeof afterDfd !== 'object') {
        return typeof afterDfd === 'object' ? attachMermaidToDfd(afterDfd) : afterDfd;
    }

    const levelMap = new Map(beforeLevels.map((lvl) => [lvl.level, lvl]));
    for (const lvl of afterLevels) {
        levelMap.set(lvl.level, lvl);
    }
    const mergedLevels = Array.from(levelMap.entries())
        .sort(([a], [b]) => a - b)
        .map(([, lvl]) => ({
            level: lvl.level,
            title: lvl.title,
            ...(lvl.parentProcessId ? { parentProcessId: lvl.parentProcessId } : {}),
            direction: lvl.direction,
            nodes: lvl.nodes,
            flows: lvl.flows,
            mermaidCode: lvl.mermaidCode,
        }));

    const caption = (typeof afterDfd.caption === 'string' && afterDfd.caption.trim())
        ? afterDfd.caption
        : beforeDfd.caption;
    const syntaxExplanation = (typeof afterDfd.syntaxExplanation === 'string' && afterDfd.syntaxExplanation.trim())
        ? afterDfd.syntaxExplanation
        : beforeDfd.syntaxExplanation;

    return attachMermaidToDfd({
        ...(caption ? { caption } : {}),
        ...(syntaxExplanation ? { syntaxExplanation } : {}),
        levels: mergedLevels,
    });
};

const additionalDiagramKey = (d, idx) => {
    const type = String(d?.type || '').trim().toLowerCase();
    const title = String(d?.title || '').trim().toLowerCase();
    if (type && title) return `${type}::${title}`;
    return type || title || `idx:${idx}`;
};

const mergeAdditionalDiagrams = (beforeArr, afterArr) => {
    if (!Array.isArray(afterArr) || afterArr.length === 0) return beforeArr;
    if (!Array.isArray(beforeArr) || beforeArr.length === 0) return afterArr;

    const merged = [...beforeArr];
    afterArr.forEach((nextItem, idx) => {
        if (!nextItem || typeof nextItem?.code !== 'string' || !nextItem.code.trim()) return;
        const key = additionalDiagramKey(nextItem, idx);
        let matchIdx = merged.findIndex((prev, pIdx) => additionalDiagramKey(prev, pIdx) === key);
        if (matchIdx === -1 && nextItem.type) {
            const typeMatches = merged
                .map((prev, pIdx) => (String(prev?.type || '').trim().toLowerCase() === String(nextItem.type).trim().toLowerCase() ? pIdx : -1))
                .filter((pIdx) => pIdx !== -1);
            if (typeMatches.length === 1) matchIdx = typeMatches[0];
        }
        if (matchIdx !== -1) {
            merged[matchIdx] = { ...merged[matchIdx], ...nextItem };
        } else {
            merged.push(nextItem);
        }
    });
    return merged;
};

/**
 * Merge a refined Appendices (or format `diagrams`) section over the draft without losing diagrams.
 */
export const mergeRefinedAppendices = (draft, refined) => {
    const sectionKey = draft?.appendices?.analysisModels
        ? 'appendices'
        : (draft?.diagrams?.analysisModels ? 'diagrams' : null);
    if (!sectionKey) return { ...draft, ...refined };

    const before = draft[sectionKey].analysisModels;
    const after = refined?.[sectionKey]?.analysisModels ?? {};
    const models = { ...before, ...after };

    for (const key of FIXED_DIAGRAMS) {
        if (after[key] !== undefined && !models[key]?.code?.trim() && before[key]?.code) {
            models[key] = before[key];
        } else if (after[key] === undefined && before[key]) {
            models[key] = before[key];
        }
    }

    if (after.dataFlowDiagram && normalizeDfdLevels(after.dataFlowDiagram).length > 0) {
        models.dataFlowDiagram = mergeDfdModels(before.dataFlowDiagram, after.dataFlowDiagram);
    } else if (before.dataFlowDiagram) {
        models.dataFlowDiagram = before.dataFlowDiagram;
    }

    models.additionalDiagrams = mergeAdditionalDiagrams(before.additionalDiagrams, after.additionalDiagrams);

    return {
        ...draft,
        ...refined,
        [sectionKey]: { ...draft[sectionKey], ...refined?.[sectionKey], analysisModels: models }
    };
};

export const isApprovedStatus = (status) => {
    const normalized = String(status ?? '').trim().toUpperCase();
    return normalized.startsWith('APPROVE') || normalized === 'PASS' || normalized === 'PASSED';
};

const IEEE_ALIAS_MAP = new Map([
    ['shell', 'Shell'],
    ['introduction', 'Shell'],
    ['overalldescription', 'Shell'],
    ['features', 'Features'],
    ['systemfeatures', 'Features'],
    ['requirements', 'Requirements'],
    ['externalinterfacerequirements', 'Requirements'],
    ['nonfunctionalrequirements', 'Requirements'],
    ['otherrequirements', 'Requirements'],
    ['glossary', 'Requirements'],
    ['appendices', 'Appendices'],
    ['analysismodels', 'Appendices'],
    ['tbdlist', 'Appendices']
]);

const DIAGRAM_REF_RE = /diagram|dfd|data flow|flowchart|erd|entity relationship|sequence|state\s*diagram|class\s*diagram|c4(?:context|container|component|dynamic|deployment)?|gantt|timeline|mindmap|journey|quadrant|requirement\s*diagram|git\s*graph|architecture-?beta|block-?beta|mermaid|additionaldiagram|tbd|appendix|appendices/i;

function inferLegacyTarget(issueText = '') {
    const lower = String(issueText || '').toLowerCase();
    if (DIAGRAM_REF_RE.test(lower)) return 'Appendices';
    if (/requirement|security|performance|nfr|interface|glossary|scalab|uptime/.test(lower)) return 'Requirements';
    if (/feature|function|stimulus|behavior|behaviour/.test(lower)) return 'Features';
    return 'Shell';
}

function inferFormatTargetSection(item, spec) {
    const sections = Array.isArray(spec?.sections) ? spec.sections : [];
    if (sections.length === 0) return null;

    const rawId = String(item?.targetSectionId || '').trim();
    if (rawId) {
        const direct = sections.find(
            (s) => s.id.toLowerCase() === rawId.toLowerCase() || s.title.toLowerCase() === rawId.toLowerCase()
        );
        if (direct) return direct.id;
    }

    const combined = `${item?.location || ''} ${item?.issue || ''}`.toLowerCase();
    for (const sec of sections) {
        if (combined.includes(sec.id.toLowerCase()) || combined.includes(sec.title.toLowerCase())) {
            return sec.id;
        }
    }

    if (/trace|matrix|rtm|coverage|cross[- ]?ref/i.test(combined)) {
        const rtmSec = sections.find((s) => s.kind === 'traceability-matrix');
        if (rtmSec) return rtmSec.id;
    }
    if (/table|test case|script|step|verification|matrix/.test(combined)) {
        const tableSec = sections.find((s) => s.kind === 'table');
        if (tableSec) return tableSec.id;
    }
    if (DIAGRAM_REF_RE.test(combined)) {
        const diagSec = sections.find((s) => s.kind === 'diagrams' || s.id === 'appendices' || s.id === 'diagrams');
        if (diagSec) return diagSec.id;
    }
    if (/story|stories|acceptance/.test(combined)) {
        const storySec = sections.find((s) => s.kind === 'user-stories');
        if (storySec) return storySec.id;
    }
    if (/nfr|security|performance|attribute|safety|usability|legal|fitcriterion|verificationmethod/.test(combined)) {
        const nfrSec = sections.find((s) => /nonFunctional|systemAttributes|verification/i.test(s.id));
        if (nfrSec) return nfrSec.id;
    }
    if (/glossary|terminology|definition|naming/.test(combined)) {
        const glossSec = sections.find((s) => s.kind === 'glossary');
        if (glossSec) return glossSec.id;
    }
    if (/feature|function|functional/.test(combined)) {
        const featSec = sections.find((s) => s.kind === 'feature-list');
        if (featSec) return featSec.id;
    }

    return sections.find((s) => ['feature-list', 'user-stories'].includes(s.kind))?.id || sections[0].id;
}

/**
 * Resolves all distinct affected repair targets from Reviewer feedback, Critic structured/critical
 * issues, and deterministic linter findings across any format (`ieee830`, `iso29148`, `volere`, `agile-prd`).
 */
export function resolveAffectedTargets({ review = {}, audit = {}, deterministicFindings = [], spec = null } = {}) {
    const combinedItems = [
        ...(Array.isArray(deterministicFindings) ? deterministicFindings : []),
        ...(Array.isArray(review?.feedback) ? review.feedback : []),
        ...(Array.isArray(audit?.structuredIssues) ? audit.structuredIssues : []),
        ...(Array.isArray(audit?.criticalIssues) ? audit.criticalIssues.map((issue) => ({ severity: 'MAJOR', category: 'Quality', issue })) : []),
        ...(Array.isArray(audit?.suggestions) ? audit.suggestions.map((issue) => ({ severity: 'MINOR', category: 'Quality', issue })) : [])
    ].filter((item) => item && typeof item.issue === 'string' && item.issue.trim().length > 0);

    const isLegacy = !spec || spec.legacyPipeline;
    const groupedFeedback = new Map();

    for (const item of combinedItems) {
        let targetId;
        if (isLegacy) {
            const rawTarget = String(item.targetSectionId || '').trim().toLowerCase();
            targetId = IEEE_ALIAS_MAP.get(rawTarget) || inferLegacyTarget(`${item.location || ''} ${item.issue}`);
        } else {
            targetId = inferFormatTargetSection(item, spec);
        }
        if (!targetId) continue;
        if (!groupedFeedback.has(targetId)) groupedFeedback.set(targetId, []);
        groupedFeedback.get(targetId).push(item);
    }

    if (groupedFeedback.size === 0) {
        const fallbackTarget = isLegacy
            ? 'Shell'
            : (spec.sections?.find((s) => ['feature-list', 'user-stories'].includes(s.kind))?.id || spec.sections?.[0]?.id || 'overview');
        groupedFeedback.set(fallbackTarget, combinedItems);
    }

    return Array.from(groupedFeedback.entries())
        .slice(0, MAX_REPAIRS_PER_PASS)
        .map(([targetId, feedbackItems]) => ({ targetId, feedbackItems }));
}

function buildAdjudication({ isApproved, isExceptional, isHighQuality, review, score, deterministicFindings, repairedSections }) {
    const blockingDet = (deterministicFindings || []).filter((f) => f.severity === 'MAJOR').length;
    let agreement = 'CONFLICT';
    if (isApproved && isHighQuality && blockingDet === 0) agreement = 'AGREED_PASS';
    else if (!isApproved && (!isHighQuality || blockingDet > 0)) agreement = 'AGREED_REWORK';
    else if (isExceptional && !isApproved) agreement = 'EXCEPTIONAL_OVERRIDE';

    return {
        agreement,
        reviewerStatus: review?.status || 'UNKNOWN',
        criticScore: score,
        deterministicIssueCount: (deterministicFindings || []).length,
        repairedSections: [...repairedSections]
    };
}

const UNUSABLE = Symbol('unusable-refinement');

/**
 * Refinement only polishes a draft that already passed shape validation. A model that cannot
 * return a usable replacement section costs that one polish, not the whole run. Every other
 * failure (auth, quota, timeout, lost lease) still propagates.
 */
async function keepDraftOnUnusableOutput(targetId, refine) {
    try {
        return await refine();
    } catch (error) {
        if (error?.code !== 'AI_STRUCTURED_OUTPUT_INVALID') throw error;
        logger.warn({ msg: '[Refine] Model returned an unusable section — keeping the current draft', targetId });
        return UNUSABLE;
    }
}

/**
 * Pillar 1 — Universal Location-Bound Reflection Loop.
 * Supports ALL formats (`ieee830`, `iso29148`, `volere`, `agile-prd`) uniformly, runs Reviewer
 * and Critic audits (in parallel when enabled), integrates deterministic format linting, routes
 * defects cleanly to all flagged sections without substring guesswork, and records an explicit
 * conflict/adjudication ledger and truthful `status`.
 */
export async function runReflectionLoop({
    text, poOutput, archOutput, projectName, projectId = null, organizationId = null,
    spec = null, evidence = null, lintFn = null, parallelAudit = false, maxPasses = MAX_LOOPS,
    sections = {}, agents, sleep, emitProgress, reflectionCooldownMs, userId,
    promptVersion = null,
    resumeFrom = null, onPassComplete = null, resumeStep = {}, beforeStep, onStepComplete
}) {
    let { srsShell = {}, allFeatures = [], srsRequirements = {}, srsAppendices = {}, srsDraft } = sections;
    const { devAgent, qaAgent, criticAgent } = agents;
    const isLegacy = !spec || spec.legacyPipeline;
    const reviewEvidence = evidence ?? (text ? { rawInput: text } : null);

    let loopCount = 0;
    let finalIndustryAudit = null;
    const repairedSections = new Set();

    let bestDraft = resumeFrom?.best?.draft ?? structuredClone(srsDraft);
    let bestFeatures = resumeFrom?.best?.features ?? structuredClone(allFeatures);
    let bestScore = resumeFrom?.best?.score ?? -1;
    let bestAudit = resumeFrom?.best?.audit ?? null;

    if (resumeFrom) {
        loopCount = resumeFrom.loopCount ?? 0;
        finalIndustryAudit = resumeFrom.finalIndustryAudit ?? null;
        if (resumeFrom.done) {
            logger.info("[Resume] Reflection loop already satisfied the quality bar — skipping");
            return { srsDraft, loopCount, finalIndustryAudit };
        }
        logger.info({ msg: '[Resume] Continuing reflection loop', completedPasses: loopCount });
    }

    logger.info("    [Pause] Cooling down before Reflection Loop (GCP Quota Safety)...");
    await sleep(reflectionCooldownMs);

    let { review, audit } = resumeStep;
    while (loopCount < maxPasses) {
        logger.info(`--> Pillar 1: Universal Reflection Pass ${loopCount + 1}${spec ? ` (${spec.id})` : ''}`);
        emitProgress('reflection', `Reviewing quality (pass ${loopCount + 1}/${maxPasses})...`);

        const lintReport = typeof lintFn === 'function' ? lintFn(srsDraft, spec) : null;
        const deterministicFindings = Array.isArray(lintReport?.deterministicFindings) ? lintReport.deterministicFindings : [];
        const hasBlockingLint = deterministicFindings.some((f) => f.severity === 'MAJOR');

        if (!review && !audit && parallelAudit) {
            beforeStep?.('reflection_review');
            [review, audit] = await Promise.all([
                qaAgent.reviewSRS(poOutput, srsDraft, spec, reviewEvidence),
                criticAgent.auditSRS(poOutput, srsDraft, spec, reviewEvidence)
            ]);
            await onStepComplete?.({ review, audit }, 'reflection_audit');
        } else {
            if (!review) {
                beforeStep?.('reflection_review');
                review = await qaAgent.reviewSRS(poOutput, srsDraft, spec, reviewEvidence);
                await onStepComplete?.({ review }, 'reflection_review');
            }
            if (!audit) {
                beforeStep?.('reflection_audit');
                audit = await criticAgent.auditSRS(poOutput, srsDraft, spec, reviewEvidence);
                await onStepComplete?.({ review, audit }, 'reflection_audit');
            }
        }

        const score = normalizeScore(audit?.overallScore, audit?.scores);
        if (audit && score !== null && score !== audit.overallScore) {
            logger.warn({
                msg: '[Senior QA Critic] Rescaled overall score to 0-100',
                reported: audit.overallScore,
                normalized: score
            });
            audit.overallScore = score;
        }

        const isApproved = isApprovedStatus(review?.status);
        const isHighQuality = score === null ? isApproved : score >= QUALITY_THRESHOLD;
        const isExceptional = score !== null && score >= EXCEPTIONAL_SCORE;
        const gateCleared = (isApproved || isExceptional) && isHighQuality && !hasBlockingLint;

        const auditStatus = score === null && !review?.status
            ? 'UNAVAILABLE'
            : (gateCleared ? 'PASSED' : 'NEEDS_WORK');

        finalIndustryAudit = {
            ...(audit || { overallScore: score ?? 0, scores: {}, criticalIssues: [], suggestions: [] }),
            status: auditStatus,
            adjudication: buildAdjudication({
                isApproved, isExceptional, isHighQuality, review, score, deterministicFindings, repairedSections
            })
        };

        logger.info(`    Review Status: ${review?.status}, Quality Score: ${score ?? 'unavailable'}, Gate: ${auditStatus}`);

        if (score !== null) {
            if (score > bestScore) {
                bestScore = score;
                bestDraft = structuredClone(srsDraft);
                bestFeatures = structuredClone(allFeatures);
                bestAudit = structuredClone(finalIndustryAudit);
            } else if (bestScore > 0 && score < bestScore - 5) {
                logger.warn({
                    msg: '[Quality Gate] Quality regression detected (>5pt drop). Rolling back to prior best draft.',
                    currentScore: score,
                    priorBestScore: bestScore
                });
                srsDraft = structuredClone(bestDraft);
                finalIndustryAudit = bestAudit;
                await onPassComplete?.({ loopCount, finalIndustryAudit: bestAudit, srsDraft: bestDraft, allFeatures: bestFeatures, done: true });
                break;
            }
        }

        if (gateCleared) {
            logger.info(`    [OK] Quality threshold met${isExceptional && !isApproved ? " (Exceptional Score Override)" : ""}. Exiting reflection loop.`);
            // The draft that just cleared the gate is the result. This used to swap in the earliest
            // highest-scoring draft and label it PASSED, which returned the unrepaired draft whenever a
            // repair did not raise the score (a tie keeps the older one), or an earlier draft the
            // reviewer had rejected. A draft that has cleared the gate is never worse than one that has not.
            finalIndustryAudit = { ...finalIndustryAudit, status: 'PASSED' };
            await onPassComplete?.({ loopCount, finalIndustryAudit, srsDraft, allFeatures, done: true });
            break;
        }

        loopCount++;

        const reason = hasBlockingLint
            ? `Deterministic Lint Defects: ${deterministicFindings.filter(f => f.severity === 'MAJOR').length}`
            : (!isApproved
                ? `QA Status: ${review?.status || 'REJECTED'}`
                : `Quality Score: ${score ?? 'unavailable'} < ${QUALITY_THRESHOLD}`);

        const repairTargets = resolveAffectedTargets({ review, audit, deterministicFindings, spec });
        logger.info(`    [Refine] ${reason}. Performing surgical refinement on [${repairTargets.map(t => t.targetId).join(', ')}]...`);
        emitProgress('reflection_refine', `Refining ${repairTargets.map(t => t.targetId).join(', ')} (${reason})...`);

        for (const { targetId, feedbackItems } of repairTargets) {
            if (isLegacy) {
                let targetDraft = { ...srsShell };
                if (targetId === 'Appendices') targetDraft = { ...srsAppendices };
                else if (targetId === 'Requirements') targetDraft = { ...srsRequirements };
                else if (targetId === 'Features') targetDraft = { systemFeatures: allFeatures };

                const cacheScope = {
                    userId,
                    projectId,
                    organizationId,
                    sectionName: targetId,
                    targetDraft,
                    feedback: feedbackItems,
                    rawInput: text,
                    requirements: poOutput,
                    architecture: archOutput,
                    modelProvider: devAgent?.provider || null,
                    modelName: devAgent?.modelName || null,
                    promptVersion
                };

                beforeStep?.('reflection_refine');
                const cached = await lookupRefinement(cacheScope);
                const refinedSection = cached ?? await keepDraftOnUnusableOutput(targetId, () => devAgent.refineSRS(
                    text,
                    poOutput,
                    archOutput,
                    targetDraft,
                    targetId,
                    feedbackItems,
                    { projectName }
                ));
                if (refinedSection === UNUSABLE) continue;
                repairedSections.add(targetId);
                if (!cached && refinedSection) {
                    await storeRefinement({ ...cacheScope, output: refinedSection });
                }

                if (targetId === 'Shell') {
                    srsDraft = { ...srsDraft, ...refinedSection };
                    srsShell = { ...srsShell, ...refinedSection };
                } else if (targetId === 'Features') {
                    if (refinedSection?.systemFeatures) allFeatures = refinedSection.systemFeatures;
                    srsDraft.systemFeatures = allFeatures;
                } else if (targetId === 'Requirements') {
                    srsDraft = { ...srsDraft, ...refinedSection };
                    srsRequirements = { ...srsRequirements, ...refinedSection };
                } else if (targetId === 'Appendices') {
                    srsDraft = mergeRefinedAppendices(srsDraft, refinedSection);
                    srsAppendices = { appendices: srsDraft.appendices };
                }
            } else {
                const sectionDraft = { [targetId]: srsDraft?.[targetId] };
                const cacheScope = {
                    userId,
                    projectId,
                    organizationId,
                    sectionName: `${spec.id}:${targetId}`,
                    targetDraft: sectionDraft,
                    feedback: feedbackItems,
                    rawInput: text,
                    requirements: poOutput,
                    architecture: archOutput,
                    modelProvider: devAgent?.provider || null,
                    modelName: devAgent?.modelName || null,
                    promptVersion
                };

                beforeStep?.('reflection_refine');
                const cached = await lookupRefinement(cacheScope);
                const refinedSection = cached ?? await keepDraftOnUnusableOutput(targetId, () => devAgent.refineFormatSection(text, {
                    spec,
                    sectionId: targetId,
                    sectionDraft,
                    poOutput,
                    architecture: archOutput,
                    priorSections: compactFormatPriorSections(srsDraft, spec),
                    feedback: feedbackItems,
                    settings: { projectName, version: promptVersion }
                }));
                if (refinedSection === UNUSABLE) continue;
                repairedSections.add(targetId);
                if (!cached && refinedSection) {
                    await storeRefinement({ ...cacheScope, output: refinedSection });
                }

                if (targetId === 'appendices' || targetId === 'diagrams' || spec?.sections?.find((s) => s.id === targetId)?.kind === 'diagrams') {
                    srsDraft = mergeRefinedAppendices(srsDraft, refinedSection);
                } else if (refinedSection && typeof refinedSection === 'object') {
                    srsDraft = normalizeFormatDoc({ ...srsDraft, ...refinedSection }, spec);
                }
                srsDraft.formatId = spec.id;
                srsDraft.formatName = spec.name;
            }
        }

        finalIndustryAudit.adjudication.repairedSections = [...repairedSections];

        await onPassComplete?.({
            loopCount, finalIndustryAudit, srsDraft, allFeatures, done: false,
            best: bestScore > 0 ? { draft: bestDraft, features: bestFeatures, score: bestScore, audit: bestAudit } : null
        });
        review = undefined;
        audit = undefined;
    }

    const countMajorDet = (report) => (Array.isArray(report?.deterministicFindings)
        ? report.deterministicFindings.filter((f) => ['CRITICAL', 'MAJOR'].includes(String(f?.severity || '').toUpperCase())).length
        : 0);

    // Targeted per-feature fallback: if IEEE systemFeatures still have prose-free requirements
    // (e.g. "P-REQ-001"), regenerate ONLY those failing feature entries rather than discarding valid ones.
    if ((!spec || spec.id === 'ieee830') && Array.isArray(srsDraft?.systemFeatures) && typeof devAgent?.generateFeatures === 'function') {
        const srsShell = { introduction: srsDraft.introduction, overallDescription: srsDraft.overallDescription };
        for (let idx = 0; idx < srsDraft.systemFeatures.length; idx++) {
            const broken = srsDraft.systemFeatures[idx];
            const missingBefore = countFeatureEmptyRequirements(broken);
            if (missingBefore <= 0) continue;
            const featureName = broken?.name || `Feature #${idx + 1}`;
            const poList = Array.isArray(poOutput?.features) ? poOutput.features : [];
            const outline = poList.find((f) => f?.name === featureName) || { name: featureName, description: broken?.description };
            const repairInstruction = `Feature "${featureName}" still contains ${missingBefore} requirement(s) without specification prose (bare ID or empty). Write full, testable specification sentences for every requirement; never emit ID-only placeholders like "P-REQ-001".`;
            try {
                const regenerated = await devAgent.generateFeatures(
                    text, srsShell, poOutput, archOutput, [outline], { projectName, repairInstruction }
                );
                const candidate = Array.isArray(regenerated?.systemFeatures) && regenerated.systemFeatures[0]
                    ? regenerated.systemFeatures[0]
                    : null;
                if (candidate && Array.isArray(candidate.functionalRequirements) && countFeatureEmptyRequirements(candidate) < missingBefore) {
                    srsDraft.systemFeatures[idx] = candidate;
                    repairedSections.add('Features');
                }
            } catch (err) {
                if (err?.invocationDeadline || err?.paused) throw err;
                logger.warn({ msg: 'Post-reflection per-feature regeneration failed', featureName, error: err?.message });
            }
        }
    }

    if (typeof lintFn === 'function' && finalIndustryAudit && repairedSections.size > 0) {
        const refreshedLint = lintFn(srsDraft, spec);
        if (Array.isArray(refreshedLint?.deterministicFindings)) {
            finalIndustryAudit.deterministicFindings = refreshedLint.deterministicFindings;
            if (finalIndustryAudit.adjudication) {
                finalIndustryAudit.adjudication.deterministicCriticalOrMajor = countMajorDet(refreshedLint);
            }
        }
    }

    if (bestScore > 0 && srsDraft !== bestDraft) {
        const currentMajorDet = typeof lintFn === 'function'
            ? countMajorDet(lintFn(srsDraft, spec))
            : countMajorDet(finalIndustryAudit);
        const bestMajorDet = typeof lintFn === 'function'
            ? countMajorDet(lintFn(bestDraft, spec))
            : countMajorDet(bestAudit);
        const shouldRevertToBest = bestMajorDet < currentMajorDet
            || (bestMajorDet === currentMajorDet && repairedSections.size === 0);
        if (shouldRevertToBest) {
            srsDraft = bestDraft;
            finalIndustryAudit = bestAudit || finalIndustryAudit;
        }
    }

    if (finalIndustryAudit?.adjudication) {
        finalIndustryAudit.adjudication.repairedSections = [...repairedSections];
    }

    return { srsDraft, loopCount, finalIndustryAudit };
}
