import { resolveFormatSpec } from '../formats/index.js';
import { normalizeDfdLevels } from './dfdMermaid.js';

const compactDiagramMetadata = (analysisModels = {}) => {
    if (!analysisModels || typeof analysisModels !== 'object') return {};
    const summary = {};
    for (const [k, v] of Object.entries(analysisModels)) {
        if (!v) continue;
        if (k === 'dataFlowDiagram') {
            const levels = normalizeDfdLevels(v);
            summary[k] = {
                caption: v?.caption,
                hasCode: typeof v === 'string' ? Boolean(v.trim()) : levels.length > 0,
                levelCount: levels.length,
                levelTitles: levels.map((lvl) => lvl.title).filter(Boolean),
            };
        } else if (k === 'additionalDiagrams' && Array.isArray(v)) {
            summary[k] = v.slice(0, 12).map((d) => ({
                type: d?.type,
                title: d?.title,
                appliesTo: d?.appliesTo,
                rationale: d?.rationale ? cleanTruncate(d.rationale, 160) : undefined,
                caption: d?.caption,
                hasCode: Boolean(typeof d?.code === 'string' && d.code.trim()),
            }));
        } else {
            const code = typeof v === 'string' ? v : v?.code;
            summary[k] = {
                caption: v?.caption,
                hasCode: Boolean(typeof code === 'string' && code.trim()),
            };
        }
    }
    return summary;
};

// Review snapshot limits. A reviewer cannot catch a reversed rule or an invented number in text it
// never saw: the Room 4 rule ("... within 48 hours ...") sits at the end of a ~260 character
// requirement, so the old 180 character cut hid exactly the clause that was wrong. The brief is
// shown whole up to a generous cap for the same reason.
const REVIEW_REQUIREMENT_CHARS = 420;
const REVIEW_NFR_CHARS = 360;
const REVIEW_BRIEF_CHARS = 6000;

const cleanTruncate = (value, maxChars = 1200) => {
    if (value === null || value === undefined) return value;
    const text = typeof value === 'string' ? value.trim() : JSON.stringify(value);
    if (text.length <= maxChars) return text;

    // Truncate at nearest sentence or word boundary to prevent corrupted tokens
    const sliced = text.slice(0, maxChars);
    const lastPunctuation = Math.max(sliced.lastIndexOf('. '), sliced.lastIndexOf(';\n'), sliced.lastIndexOf('\n'));
    if (lastPunctuation > maxChars * 0.5) {
        return sliced.slice(0, lastPunctuation + 1);
    }
    const lastSpace = sliced.lastIndexOf(' ');
    return lastSpace > 0 ? `${sliced.slice(0, lastSpace)}...` : `${sliced}...`;
};

export const stringifyForPrompt = (value, maxChars = null) => {
    if (value === undefined) return '';
    let text;
    try {
        text = typeof value === 'string' ? value : JSON.stringify(value);
    } catch {
        text = String(value);
    }
    if (!text) return '';
    return maxChars ? cleanTruncate(text, maxChars) : text;
};

const compactRequirementItem = (item, maxChars = 220) => {
    if (item === null || item === undefined) return item;
    if (typeof item === 'string') return cleanTruncate(item, maxChars);
    if (typeof item !== 'object') return cleanTruncate(String(item), maxChars);

    const out = {};
    if (item.id !== undefined) out.id = item.id;
    if (item.name !== undefined) out.name = cleanTruncate(item.name, 120);
    if (item.priority !== undefined) out.priority = item.priority;
    if (item.verificationMethod !== undefined) out.verificationMethod = item.verificationMethod;
    if (item.description !== undefined) out.description = cleanTruncate(item.description, maxChars);
    if (item.rationale !== undefined) out.rationale = cleanTruncate(item.rationale, 180);
    if (item.fitCriterion !== undefined) out.fitCriterion = cleanTruncate(item.fitCriterion, 180);
    if (item.source !== undefined) out.source = cleanTruncate(item.source, 120);
    if (Object.keys(out).length > 0) return out;
    return cleanTruncate(item, maxChars);
};

const compactFeature = (feature) => {
    const rawReqs = Array.isArray(feature?.functionalRequirements) ? feature.functionalRequirements : [];
    return {
        name: feature?.name || feature?.featureName || "Unnamed Feature",
        priority: feature?.priority || "Medium",
        description: cleanTruncate(feature?.description, 280),
        stimulusResponseSequences: Array.isArray(feature?.stimulusResponseSequences)
            ? feature.stimulusResponseSequences.slice(0, 3).map(item => cleanTruncate(item, 160))
            : [],
        functionalRequirements: rawReqs.map(item => compactRequirementItem(item, REVIEW_REQUIREMENT_CHARS)),
        functionalRequirementCount: rawReqs.length,
    };
};

const compactRequirementGroup = (requirements = {}, maxChars = REVIEW_NFR_CHARS) => Object.fromEntries(
    Object.entries(requirements && typeof requirements === 'object' ? requirements : {}).map(([key, value]) => [
        key,
        Array.isArray(value)
            ? {
                count: value.length,
                items: value.map(item => compactRequirementItem(item, maxChars)),
            }
            : cleanTruncate(value, 360)
    ])
);

const compactStoryItem = (story) => ({
    ...(story?.id ? { id: story.id } : {}),
    ...(story?.epic ? { epic: story.epic } : {}),
    role: story?.role,
    action: cleanTruncate(story?.action, 200),
    benefit: cleanTruncate(story?.benefit, 200),
    ...(story?.priority ? { priority: story.priority } : {}),
    acceptanceCriteria: Array.isArray(story?.acceptanceCriteria)
        ? story.acceptanceCriteria.slice(0, 5).map(item => cleanTruncate(item, 180))
        : [],
});

const compactDynamicSection = (section, value, limitMultiplier = 1) => {
    if (value === undefined || value === null) return value;
    const scale = (n) => Math.round(n * limitMultiplier);

    switch (section.kind) {
        case 'prose':
            return cleanTruncate(value, scale(500));
        case 'list':
        case 'shell-list':
            return Array.isArray(value)
                ? value.map(item => compactRequirementItem(item, scale(200)))
                : cleanTruncate(value, scale(360));
        case 'group':
            return compactRequirementGroup(value, scale(REVIEW_NFR_CHARS));
        case 'feature-list':
            return Array.isArray(value) ? value.map(compactFeature) : value;
        case 'user-classes':
        case 'stakeholders':
        case 'personas':
            return Array.isArray(value)
                ? value.map(item => compactRequirementItem(item, scale(240)))
                : value;
        case 'user-stories':
            return Array.isArray(value) ? value.map(compactStoryItem) : value;
        case 'issues':
            return Array.isArray(value)
                ? value.map(item => compactRequirementItem(item, scale(220)))
                : value;
        case 'glossary':
            return Array.isArray(value)
                ? value.slice(0, 20).map(item => compactRequirementItem(item, scale(160)))
                : value;
        case 'diagrams':
            return {
                tbdList: Array.isArray(value?.tbdList)
                    ? value.tbdList.map(item => cleanTruncate(item, scale(320)))
                    : [],
                diagramCaptions: compactDiagramMetadata(value?.analysisModels),
            };
        default:
            return cleanTruncate(value, scale(360));
    }
};

const compactFormatSections = (srsContent, spec, limitMultiplier = 1) => {
    const out = {
        formatId: spec.id,
        formatName: spec.name,
        projectTitle: srsContent?.projectTitle,
    };
    for (const section of spec.sections) {
        if (srsContent?.[section.id] !== undefined) {
            out[section.id] = compactDynamicSection(section, srsContent[section.id], limitMultiplier);
        }
    }
    return out;
};

const extractRagReferenceHeaders = (ragContext = '') => {
    if (typeof ragContext !== 'string' || !ragContext.trim()) return [];
    const lines = ragContext.split('\n').filter(line => line.includes('[REF '));
    return lines.slice(0, 12).map(line => cleanTruncate(line.replace(/^-+\s*/, '').replace(/\s*-+$/, ''), 160));
};

/**
 * Creates a comprehensive snapshot of original requirements & draft for Critic 6Cs audits.
 * Format-aware: preserves IEEE-830 fields cleanly and derives sections dynamically from
 * the document's format (its template snapshot when it has one).
 * Optionally attaches raw stakeholder excerpt and retrieved RAG reference headers so
 * reviewers can verify provenance beyond the PO summary.
 */
export const createReviewSnapshot = (originalRequirements, srsContent, evidence = null) => {
    const origFeatures = originalRequirements?.features || originalRequirements?.systemFeatures || [];
    const spec = resolveFormatSpec(srsContent);
    const provenance = evidence && (evidence.rawInput || evidence.ragContext || Array.isArray(evidence.retrievedRefs))
        ? {
            ...(evidence.rawInput ? { rawInputExcerpt: cleanTruncate(evidence.rawInput, REVIEW_BRIEF_CHARS) } : {}),
            retrievedRefs: Array.isArray(evidence.retrievedRefs)
                ? evidence.retrievedRefs.slice(0, 12)
                : extractRagReferenceHeaders(evidence.ragContext)
        }
        : null;

    const originalIntent = {
        projectTitle: originalRequirements?.projectTitle,
        scopeSummary: cleanTruncate(originalRequirements?.scopeSummary, 500),
        features: origFeatures.map(compactFeature),
        userStories: Array.isArray(originalRequirements?.userStories)
            ? originalRequirements.userStories.map(story => ({
                role: story?.role,
                action: story?.action,
                benefit: story?.benefit,
                acceptanceCriteria: Array.isArray(story?.acceptanceCriteria)
                    ? story.acceptanceCriteria.slice(0, 3).map(item => cleanTruncate(item, 160))
                    : [],
            }))
            : [],
    };

    if (!spec.legacyPipeline) {
        return {
            originalIntent,
            ...(provenance ? { evidence: provenance } : {}),
            srsDraft: compactFormatSections(srsContent, spec, 1),
        };
    }

    const draftFeatures = srsContent?.systemFeatures || [];
    return {
        originalIntent,
        ...(provenance ? { evidence: provenance } : {}),
        srsDraft: {
            projectTitle: srsContent?.projectTitle,
            introduction: {
                purpose: cleanTruncate(srsContent?.introduction?.purpose, 400),
                productScope: cleanTruncate(srsContent?.introduction?.productScope, 500),
            },
            productFunctions: Array.isArray(srsContent?.overallDescription?.productFunctions)
                ? srsContent.overallDescription.productFunctions.map(item => cleanTruncate(item, 180))
                : [],
            systemFeatures: draftFeatures.map(compactFeature),
            systemFeatureCount: draftFeatures.length,
            externalInterfaceRequirements: compactRequirementGroup(srsContent?.externalInterfaceRequirements),
            nonFunctionalRequirements: compactRequirementGroup(srsContent?.nonFunctionalRequirements),
            otherRequirements: Array.isArray(srsContent?.otherRequirements)
                ? srsContent.otherRequirements.map(item => cleanTruncate(item, 180))
                : [],
            glossary: Array.isArray(srsContent?.glossary)
                ? srsContent.glossary.slice(0, 12).map(item => cleanTruncate(item, 140))
                : [],
            appendices: {
                tbdList: Array.isArray(srsContent?.appendices?.tbdList)
                    ? srsContent.appendices.tbdList.map(item => cleanTruncate(item, 400))
                    : [],
                diagramCaptions: compactDiagramMetadata(srsContent?.appendices?.analysisModels),
            },
        },
    };
};

/**
 * Creates a compact snapshot of the SRS optimised for chat prompt injection.
 * Preserves the top-level sections of the document's own format.
 */
export const createChatSnapshot = (srsContent) => {
    const spec = resolveFormatSpec(srsContent);
    if (!spec.legacyPipeline) {
        return compactFormatSections(srsContent, spec, 1.5);
    }

    return {
        formatId: srsContent?.formatId || 'ieee830',
        projectTitle: srsContent?.projectTitle,
        introduction: {
            purpose: cleanTruncate(srsContent?.introduction?.purpose, 1200),
            productScope: cleanTruncate(srsContent?.introduction?.productScope, 1200),
            intendedAudience: cleanTruncate(srsContent?.introduction?.intendedAudience, 600),
        },
        overallDescription: {
            productPerspective: cleanTruncate(srsContent?.overallDescription?.productPerspective, 1000),
            productFunctions: Array.isArray(srsContent?.overallDescription?.productFunctions)
                ? srsContent.overallDescription.productFunctions.map(item => cleanTruncate(item, 400))
                : [],
            userClassesAndCharacteristics: Array.isArray(srsContent?.overallDescription?.userClassesAndCharacteristics)
                ? srsContent.overallDescription.userClassesAndCharacteristics.map(uc => ({
                    userClass: uc?.userClass,
                    characteristics: cleanTruncate(uc?.characteristics, 350)
                }))
                : [],
        },
        systemFeatureCount: Array.isArray(srsContent?.systemFeatures) ? srsContent.systemFeatures.length : 0,
        systemFeatures: Array.isArray(srsContent?.systemFeatures)
            ? srsContent.systemFeatures.map(feature => ({
                name: feature?.name || feature?.featureName || 'Unnamed',
                priority: feature?.priority,
                description: cleanTruncate(feature?.description, 800),
                functionalRequirements: Array.isArray(feature?.functionalRequirements)
                    ? feature.functionalRequirements.map(r => cleanTruncate(r, 350))
                    : [],
                functionalRequirementCount: Array.isArray(feature?.functionalRequirements) ? feature.functionalRequirements.length : 0,
            }))
            : [],
        nonFunctionalRequirements: compactRequirementGroup(srsContent?.nonFunctionalRequirements),
        appendices: {
            diagramCaptions: compactDiagramMetadata(srsContent?.appendices?.analysisModels),
        },
    };
};

/** Compact already-generated chunks passed forward inside generateFormatDoc once they grow large. */
export const compactFormatPriorSections = (priorSections = {}, spec) => {
    if (!priorSections || Object.keys(priorSections).length === 0) return {};
    if (JSON.stringify(priorSections).length <= 6000) return priorSections;
    return compactFormatSections(priorSections, spec, 0.8);
};

/**
 * Compact SRS shell passed to feature generation chunks — preserves scope,
 * product functions, and user classes while dropping verbose intro/history prose.
 */
export const compactShellForFeatures = (shell = {}) => ({
    projectTitle: shell?.projectTitle,
    productScope: cleanTruncate(shell?.introduction?.productScope, 600),
    productFunctions: Array.isArray(shell?.overallDescription?.productFunctions)
        ? shell.overallDescription.productFunctions.slice(0, 12).map((item) => cleanTruncate(item, 250))
        : [],
    userClasses: Array.isArray(shell?.overallDescription?.userClassesAndCharacteristics)
        ? shell.overallDescription.userClassesAndCharacteristics.map((uc) => uc?.userClass).filter(Boolean)
        : [],
});

/**
 * Compact Section 1 + Section 2 digest for requirements/glossary generation —
 * preserves feature names and requirement IDs/titles without repeating full
 * multi-paragraph prose and stimulus/response blocks (~8x smaller token footprint).
 */
export const compactSectionsForRequirements = (sections1And2 = {}) => ({
    ...compactShellForFeatures(sections1And2),
    systemFeatures: Array.isArray(sections1And2?.systemFeatures)
        ? sections1And2.systemFeatures.map((f) => ({
            name: f?.name || f?.featureName,
            summary: cleanTruncate(f?.description, 160),
            functionalRequirements: Array.isArray(f?.functionalRequirements)
                ? f.functionalRequirements.slice(0, 2).map((r) => cleanTruncate(r, 140))
                : [],
        }))
        : [],
});

/**
 * Compact prior-sections digest for Appendices (Mermaid diagrams + TBD list) —
 * captures feature workflows, system boundaries, quality constraints, and TBD items
 * without duplicating the entire SRS body into the diagram generation call.
 */
export const compactSectionsForAppendices = (previousSections = {}) => {
    const reqs = previousSections?.nonFunctionalRequirements || {};
    const collectTbds = (node, out = []) => {
        if (out.length >= 25) return out;
        if (typeof node === 'string' && /\btbd\b|to be determined/i.test(node)) {
            out.push(cleanTruncate(node, 180));
        } else if (Array.isArray(node)) {
            node.forEach((v) => collectTbds(v, out));
        } else if (node && typeof node === 'object') {
            Object.values(node).forEach((v) => collectTbds(v, out));
        }
        return out;
    };

    return {
        ...compactSectionsForRequirements(previousSections),
        externalInterfaces: {
            userInterfaces: cleanTruncate(previousSections?.externalInterfaceRequirements?.userInterfaces, 240),
            softwareInterfaces: cleanTruncate(previousSections?.externalInterfaceRequirements?.softwareInterfaces, 240),
            communicationsInterfaces: cleanTruncate(previousSections?.externalInterfaceRequirements?.communicationsInterfaces, 240),
        },
        nfrHighlights: Object.fromEntries(
            Object.entries(reqs).map(([k, v]) => [k, Array.isArray(v) ? v.slice(0, 3).map((x) => cleanTruncate(x, 160)) : []])
        ),
        tbdMentions: collectTbds(previousSections),
    };
};
