// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
/**
 * Canonical Requirement Identity & Extraction Contract (@sra/contracts).
 *
 * Pure ES module (no Node or DOM globals) so backend, frontend, and CLI derive
 * identical, deterministic requirement identifiers across all four SRS standards.
 */

const asArray = (value) => (Array.isArray(value) ? value : []);

/*
 * Every way a requirement ID is written. Companies number by area or type as well
 * (URS-SE-01, URS_SF_01, REQ.001, REQ001), so this is read in one place by the importer and by
 * everything that reads an ID back out of a saved document.
 */
const SEGMENT = '[A-Z][A-Z0-9]{0,9}';
// Names of standards, hardware and versions that look like a compact ID.
const NOT_COMPACT = '(?!(?:ISO|IEC|IEEE|RFC|SHA|AES|RSA|UTF|TLS|SSL|HTTP|FIPS|ANSI|NIST|DIN|ASTM|CVE|WCAG|PCI|EN|BS|MD|RS|FY)\\d)';

/** Regular expression source for one requirement ID. It has no capturing groups. */
export const REQUIREMENT_ID_SOURCE = '(?:'
    + `(?:${SEGMENT}-){1,4}\\d+(?:\\.\\d+)*[a-z]?`
    + `|(?:${SEGMENT}-){1,3}[A-Z]{1,8}\\d{2,}`
    + `|(?:${SEGMENT}_){1,4}\\d{2,}`
    + '|(?:[A-Z]{2,10}\\.){1,3}\\d{2,}'
    + `|${NOT_COMPACT}[A-Z]{2,8}\\d{3,}`
    + '|[A-Z]{2,5}-[A-F0-9]{6,10}'
    + ')';

const EMBEDDED_ID_RE = new RegExp(
    `^(?:\\[(${REQUIREMENT_ID_SOURCE})\\](?:\\s*[:-]\\s*|\\s+)|(${REQUIREMENT_ID_SOURCE})\\s*[:-]\\s+)`
);

/**
 * Deterministic 32-bit FNV-1a hex digest (8 uppercase characters) for stable IDs.
 *
 * @param {string} input
 * @returns {string}
 */
export function fnv1aHex(input) {
    const str = String(input || '').trim().replace(/\s+/g, ' ');
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i += 1) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/**
 * Extract an explicit requirement identifier prefix from text if present.
 *
 * @param {string} text
 * @returns {string|null}
 */
export function extractEmbeddedReqId(text) {
    if (typeof text !== 'string') return null;
    const match = text.trim().match(EMBEDDED_ID_RE);
    return match ? (match[1] || match[2] || null) : null;
}

/**
 * Generate a deterministic requirement ID that stays stable across repeated syncs/generations.
 *
 * @param {string} prefix
 * @param {string} text
 * @param {string} [scopeKey]
 * @returns {string}
 */
export function deterministicReqId(prefix, text, scopeKey = '') {
    const cleanPrefix = String(prefix || 'REQ').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'REQ';
    return `${cleanPrefix}-${fnv1aHex(`${scopeKey}::${String(text || '').trim().replace(/\s+/g, ' ')}`)}`;
}

/**
 * A user story's three fields without their lead-in words. Models often write them into the
 * values ("As a clinician", "I want to ..."), and every renderer adds them again.
 *
 * @param {{ role?: unknown, action?: unknown, feature?: unknown, benefit?: unknown }|null} [story]
 * @returns {{ role: string, action: string, benefit: string }}
 */
export function userStoryParts(story) {
    const clean = (value, leadIn) => {
        const text = String(value ?? '').trim().replace(leadIn, '');
        let end = text.length;
        while (end > 0 && ' ,;.'.includes(text[end - 1])) end -= 1;
        return text.slice(0, end);
    };
    return {
        role: clean(story?.role, /^as an? /i),
        action: clean(story?.action || story?.feature, /^i want /i),
        benefit: clean(story?.benefit, /^so that /i)
    };
}

/**
 * Coerce any requirement entry (IEEE string, Volere shell, ISO 29148 object, or Agile story)
 * to a normalized human-readable string.
 *
 * @param {unknown} item
 * @param {{ asStored?: boolean }} [options] - `asStored` keeps a story's own lead-in words;
 *   only derived IDs want that, so that they do not change under an existing document.
 * @returns {string}
 */
export function requirementToText(item, { asStored = false } = {}) {
    if (typeof item === 'string') return item.trim();
    if (item && typeof item === 'object') {
        if (item.description) return String(item.description).trim();
        if (item.action || item.role) {
            const { role, action, benefit } = asStored ? item : userStoryParts(item);
            return `As a ${role || 'user'}, I want ${action || ''}${benefit ? `, so that ${benefit}` : ''}.`.trim();
        }
        if (item.requirement) return String(item.requirement).trim();
        if (item.text) return String(item.text).trim();
    }
    return '';
}

function prefixForSection(sectionId, kind, section = null, formatSpec = null) {
    if (section?.idPrefix) return String(section.idPrefix).trim().toUpperCase().slice(0, 32);
    if (formatSpec?.idPrefix) return String(formatSpec.idPrefix).trim().toUpperCase().slice(0, 32);
    if (kind === 'user-stories' || sectionId === 'userStories') return 'US';
    if (kind === 'shell-list' || /nonFunctional|systemAttributes/i.test(sectionId)) return 'NFR';
    if (/interface/i.test(sectionId)) return 'IF';
    return 'FR';
}

/**
 * Extract canonical, uniquely identified requirements from any supported SRA document.
 *
 * @param {object|null|undefined} doc - SRS `resultJson`
 * @param {object|null|undefined} formatSpec - Format descriptor from `@sra/contracts`
 * @param {{ withRefs?: boolean }} [options] - `withRefs` adds `ref: { container, index }`, the
 *   array slot each requirement was read from, so a merge can write back to it.
 * @returns {Array<{
 *   reqId: string,
 *   sectionId: string,
 *   sectionTitle: string,
 *   groupId: string|null,
 *   groupName: string,
 *   groupIndex: number|null,
 *   kind: string,
 *   category: string,
 *   text: string,
 *   rationale: string|null,
 *   fitCriterion: string|null,
 *   verificationMethod: string|null,
 *   acceptanceCriteria: string[],
 *   priority: string|null
 * }>}
 */
export function extractCanonicalRequirements(doc, formatSpec = null, { withRefs = false } = {}) {
    if (!doc || typeof doc !== 'object') return [];

    const results = [];
    const usedIds = new Set();

    const registerId = (candidate) => {
        if (!usedIds.has(candidate)) {
            usedIds.add(candidate);
            return candidate;
        }
        let suffix = 2;
        while (usedIds.has(`${candidate}-${suffix}`)) {
            suffix += 1;
        }
        const unique = `${candidate}-${suffix}`;
        usedIds.add(unique);
        return unique;
    };

    const trimHyphensLinear = (value) => {
        let start = 0;
        let end = value.length;
        while (start < end && value[start] === '-') start += 1;
        while (end > start && value[end - 1] === '-') end -= 1;
        return value.slice(start, end);
    };

    const resolveReqId = (item, fallbackPrefix, text, scopeKey) => {
        const rawExplicit = (item && typeof item === 'object' && (item.reqId || item.id))
            ? String(item.reqId || item.id).trim()
            : extractEmbeddedReqId(text);
        const bounded = rawExplicit ? rawExplicit.slice(0, 128).replace(/[^A-Za-z0-9._-]+/g, '-') : '';
        const sanitized = trimHyphensLinear(bounded).slice(0, 64);
        const base = sanitized || deterministicReqId(fallbackPrefix, text, scopeKey);
        return registerId(base);
    };

    const pushItem = (item, meta, index, container) => {
        const text = requirementToText(item);
        if (!text) return;
        const obj = (item && typeof item === 'object') ? item : {};
        const reqId = resolveReqId(item, meta.prefix, requirementToText(item, { asStored: true }), `${meta.sectionId}:${meta.groupName}`);
        results.push({
            reqId,
            sectionId: meta.sectionId,
            sectionTitle: meta.sectionTitle,
            groupId: meta.groupId ?? null,
            groupName: meta.groupName,
            groupIndex: meta.groupIndex ?? null,
            kind: meta.kind,
            category: meta.category,
            text,
            rationale: obj.rationale ? String(obj.rationale) : null,
            fitCriterion: obj.fitCriterion ? String(obj.fitCriterion) : null,
            verificationMethod: obj.verificationMethod ? String(obj.verificationMethod) : null,
            acceptanceCriteria: asArray(obj.acceptanceCriteria).map((c) => String(c)).filter(Boolean),
            priority: obj.priority ? String(obj.priority) : meta.defaultPriority || null,
            ...(withRefs ? { ref: { container, index } } : {})
        });
    };

    const sections = asArray(formatSpec?.sections);
    if (sections.length > 0) {
        for (const section of sections) {
            if (section.appendix) continue;
            const value = doc[section.id];
            if (!value) continue;

            if (section.kind === 'feature-list' && Array.isArray(value)) {
                value.forEach((group, groupIndex) => {
                    if (!group || typeof group !== 'object') return;
                    const groupName = group.name || group.title || `${section.title} ${groupIndex + 1}`;
                    const groupId = group.id || deterministicReqId('FEAT', groupName, section.id);
                    const reqs = asArray(group.functionalRequirements ?? group.requirements);
                    reqs.forEach((item, index, container) => {
                        pushItem(item, {
                            prefix: prefixForSection(section.id, section.kind, section, formatSpec),
                            sectionId: section.id,
                            sectionTitle: section.title,
                            groupId,
                            groupName,
                            groupIndex,
                            kind: section.kind,
                            category: 'functional',
                            defaultPriority: group.priority || null
                        }, index, container);
                    });
                });
                continue;
            }

            const isNfrList = section.kind === 'list' && /nonFunctional|systemAttributes/i.test(section.id);
            if (section.kind === 'user-stories' || section.kind === 'requirement-group' || section.kind === 'shell-list' || isNfrList) {
                asArray(value).forEach((item, index, container) => {
                    pushItem(item, {
                        prefix: prefixForSection(section.id, section.kind, section, formatSpec),
                        sectionId: section.id,
                        sectionTitle: section.title,
                        groupId: null,
                        groupName: section.title,
                        groupIndex: null,
                        kind: section.kind,
                        category: (section.kind === 'shell-list' || isNfrList) ? 'non-functional' : 'functional'
                    }, index, container);
                });
                continue;
            }

            if (section.kind === 'group' && value && typeof value === 'object') {
                for (const field of asArray(section.fields)) {
                    const list = value[field.id];
                    if (!Array.isArray(list)) continue;
                    const isNfr = /nonFunctional|systemAttributes/i.test(section.id);
                    const isShell = field.kind === 'shell-list';
                    if (!isNfr && !isShell) continue;
                    list.forEach((item, index, container) => {
                        pushItem(item, {
                            prefix: 'NFR',
                            sectionId: `${section.id}.${field.id}`,
                            sectionTitle: field.label || field.id,
                            groupId: null,
                            groupName: field.label || field.id,
                            groupIndex: null,
                            kind: field.kind,
                            category: 'non-functional'
                        }, index, container);
                    });
                }
            }
        }
        if (results.length > 0) return results;
    }

    // Fallback shape-based extraction when format descriptor is omitted
    const featureKeys = ['systemFeatures', 'systemFunctions', 'specificRequirements', 'features'];
    for (const key of featureKeys) {
        if (!Array.isArray(doc[key])) continue;
        doc[key].forEach((group, groupIndex) => {
            if (!group || typeof group !== 'object') return;
            const groupName = group.name || group.title || `Feature ${groupIndex + 1}`;
            const groupId = group.id || deterministicReqId('FEAT', groupName, key);
            asArray(group.functionalRequirements ?? group.requirements).forEach((item, index, container) => {
                pushItem(item, {
                    prefix: 'FR',
                    sectionId: key,
                    sectionTitle: key,
                    groupId,
                    groupName,
                    groupIndex,
                    kind: 'feature-list',
                    category: 'functional',
                    defaultPriority: group.priority || null
                }, index, container);
            });
        });
    }

    if (Array.isArray(doc.userStories)) {
        doc.userStories.forEach((item, index, container) => {
            pushItem(item, {
                prefix: 'US',
                sectionId: 'userStories',
                sectionTitle: 'User Stories',
                groupId: null,
                groupName: 'User Stories',
                groupIndex: null,
                kind: 'user-stories',
                category: 'functional'
            }, index, container);
        });
    }

    if (Array.isArray(doc.functionalRequirements)) {
        doc.functionalRequirements.forEach((item, index, container) => {
            pushItem(item, {
                prefix: 'FR',
                sectionId: 'functionalRequirements',
                sectionTitle: 'Functional Requirements',
                groupId: null,
                groupName: 'Functional Requirements',
                groupIndex: null,
                kind: 'requirement-group',
                category: 'functional'
            }, index, container);
        });
    }

    return results;
}
