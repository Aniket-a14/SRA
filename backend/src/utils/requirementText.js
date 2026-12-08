const REQ_ID_PATTERN = /^[A-Z][A-Z0-9]{0,7}(?:-[A-Z0-9]{1,8}){0,2}-[0-9][A-Za-z0-9.-]{0,24}$/;
const PLACEHOLDER_ONLY_PATTERN = /^(?:tbd|tba|todo|n\/a|na|none|null|undefined|pending|placeholder|blank|empty|same as above|see above|as described)$/i;

/**
 * Bounded, ReDoS-safe requirement ID prefix extractor (e.g. "FR-1", "P-REQ-001", "BH-REQ-001").
 */
export const extractRequirementPrefix = (text) => {
    if (typeof text !== 'string') return null;
    const trimmed = text.trimStart();
    if (!trimmed) return null;
    const slice = trimmed.slice(0, 48);
    let end = 0;
    while (end < slice.length && /[A-Za-z0-9._-]/.test(slice[end])) end++;
    while (end > 0 && (slice[end - 1] === '.' || slice[end - 1] === '-' || slice[end - 1] === '_')) end--;
    const candidate = slice.slice(0, end);
    return REQ_ID_PATTERN.test(candidate) ? candidate : null;
};

/**
 * Strip up to 10 leading requirement ID tokens and separator punctuation in linear time.
 */
export const stripRequirementPrefix = (text) => {
    if (typeof text !== 'string') return '';
    let idx = 0;
    const len = text.length;
    const skipSep = () => {
        while (idx < len && /[\s:,\-–—.;/]/.test(text[idx])) idx++;
    };
    for (let i = 0; i < 10 && idx < len; i++) {
        skipSep();
        if (idx >= len) break;
        const prefix = extractRequirementPrefix(text.slice(idx, idx + 48));
        if (!prefix) break;
        idx += prefix.length;
    }
    skipSep();
    return text.slice(idx).trim();
};

const getRequirementProse = (item) => {
    if (typeof item === 'string') return stripRequirementPrefix(item);
    if (!item || typeof item !== 'object') return '';
    if ('description' in item || 'text' in item || 'statement' in item || 'requirement' in item) {
        const raw = item.description ?? item.text ?? item.statement ?? item.requirement;
        return typeof raw === 'string' ? stripRequirementPrefix(raw) : '';
    }
    if ('action' in item || 'role' in item || 'benefit' in item || 'story' in item || 'title' in item) {
        return [item.title, item.role, item.action, item.benefit, item.story]
            .filter((v) => typeof v === 'string')
            .map((v) => stripRequirementPrefix(v))
            .filter(Boolean)
            .join(' ')
            .trim();
    }
    return '';
};

/**
 * Verify that a requirement string or object contains concrete specification prose beyond an ID/placeholder.
 */
export const hasRealRequirementText = (item) => {
    const prose = getRequirementProse(item).slice(0, 500).trim();
    if (!prose) return false;
    const normalized = prose.replace(/[.!?]+$/, '').trim();
    if (!normalized || PLACEHOLDER_ONLY_PATTERN.test(normalized)) return false;
    if (prose.replace(/\s+/g, '').length < 6) return false;
    const alphaWords = prose.match(/[A-Za-z]{2,}/g) || [];
    return alphaWords.length >= 2;
};

/**
 * Count missing or prose-free requirements inside a single feature object (0 if healthy or non-array).
 */
export const countFeatureEmptyRequirements = (feature) => {
    const reqs = feature?.functionalRequirements;
    if (!feature || typeof feature !== 'object' || !Array.isArray(reqs)) return 0;
    if (reqs.length === 0) return 1;
    return reqs.filter((r) => !hasRealRequirementText(r)).length;
};

/**
 * Inspect an array of system features and identify any entries with missing or prose-free requirements.
 */
export const findFeaturesFailingRequirementText = (features = []) => {
    if (!Array.isArray(features)) return { failingIndices: [], failingFeatures: [] };
    const failingFeatures = [];
    features.forEach((feature, index) => {
        const name = feature?.name || `Feature #${index + 1}`;
        const reqs = feature?.functionalRequirements;
        if (!feature || typeof feature !== 'object' || !Array.isArray(reqs) || reqs.length === 0) {
            failingFeatures.push({ index, name, reasons: ['No functional requirements listed.'] });
            return;
        }
        const reasons = [];
        reqs.forEach((req, rIdx) => {
            if (!hasRealRequirementText(req)) {
                const preview = typeof req === 'string' ? req.trim().slice(0, 40) : (req?.id || `FR #${rIdx + 1}`);
                reasons.push(`Requirement #${rIdx + 1} (${preview}) lacks specification prose.`);
            }
        });
        if (reasons.length > 0) {
            failingFeatures.push({ index, name, reasons });
        }
    });
    return {
        failingIndices: failingFeatures.map((f) => f.index),
        failingFeatures
    };
};
