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

const compactFeature = (feature) => {
    const rawReqs = Array.isArray(feature?.functionalRequirements) ? feature.functionalRequirements : [];
    return {
        name: feature?.name || feature?.featureName || "Unnamed Feature",
        priority: feature?.priority || "Medium",
        description: cleanTruncate(feature?.description, 280),
        stimulusResponseSequences: Array.isArray(feature?.stimulusResponseSequences)
            ? feature.stimulusResponseSequences.slice(0, 3).map(item => cleanTruncate(item, 160))
            : [],
        functionalRequirements: rawReqs.map(item => cleanTruncate(item, 180)),
        functionalRequirementCount: rawReqs.length,
    };
};

const compactRequirementGroup = (requirements = {}) => Object.fromEntries(
    Object.entries(requirements && typeof requirements === 'object' ? requirements : {}).map(([key, value]) => [
        key,
        {
            count: Array.isArray(value) ? value.length : (value ? 1 : 0),
            items: Array.isArray(value) ? value.map(item => cleanTruncate(item, 180)) : cleanTruncate(value, 320),
        }
    ])
);

/**
 * Creates a comprehensive snapshot of original requirements & draft for Critic 6Cs audits.
 * Preserves ALL system feature keys and full requirements to eliminate Critic blindspots.
 */
export const createReviewSnapshot = (originalRequirements, srsContent) => {
    const origFeatures = originalRequirements?.features || originalRequirements?.systemFeatures || [];
    const draftFeatures = srsContent?.systemFeatures || [];

    return {
        originalIntent: {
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
        },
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
                diagramCaptions: Object.fromEntries(
                    Object.entries(srsContent?.appendices?.analysisModels || {}).map(([key, value]) => [
                        key,
                        {
                            caption: value?.caption,
                            hasCode: Boolean(value?.code),
                        }
                    ])
                ),
            },
        },
    };
};

/**
 * Creates a compact snapshot of the SRS optimised for chat prompt injection.
 */
export const createChatSnapshot = (srsContent) => ({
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
        diagramCaptions: Object.fromEntries(
            Object.entries(srsContent?.appendices?.analysisModels || {}).map(([key, value]) => [
                key, { caption: value?.caption, hasCode: Boolean(value?.code) }
            ])
        ),
    },
});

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
