/**
 * Turn a format descriptor into the prompt's section-by-section guideline block, so the LLM
 * emits JSON keyed EXACTLY by the descriptor's section/field ids. Replaces the hardcoded
 * IEEE-830 guidelines when a non-legacy format is selected.
 */

const requirementModelNote = (model) => {
    if (model === 'iso-29148') {
        return 'Each requirement is an object: { "description" (the atomic "The system shall …" statement), "rationale" (why it exists), "verificationMethod", "source" (the stakeholder need it derives from) }. '
            + 'verificationMethod is mandatory and must be exactly one of Inspection, Analysis, Demonstration, Test — choose by how compliance is actually confirmed: '
            + 'Inspection for what can be confirmed by examining the product or its documentation without running it; '
            + 'Analysis for what is established by calculation, modelling or reasoning over evidence rather than direct observation; '
            + 'Demonstration for observable operation under normal use without instrumentation or measurement; '
            + 'Test for what requires controlled inputs and measured outputs against a defined pass criterion. '
            + 'Pick the least costly method that genuinely settles the requirement — do not label everything Test.';
    }
    if (model === 'volere-shell') {
        return 'Each requirement is a Volere SHELL object: { "description", "rationale" (why it exists), "fitCriterion" (a measurable acceptance test), "source" }. The fitCriterion is mandatory and must be objectively testable.';
    }
    if (model === 'story') {
        return 'Requirements are expressed as user stories, not "the system shall" clauses.';
    }
    return 'Each functional requirement is an atomic "The system shall …" sentence (a plain string).';
};

const KIND_SHAPE = {
    'prose': 'a single prose string',
    'list': 'an array of concise strings',
    'group': 'an object with the fields listed below',
    'feature-list': 'an array of { name, description, stimulusResponseSequences[], functionalRequirements[] }',
    'requirement-group': 'an array of requirement items',
    'user-classes': 'an array of { userClass, characteristics }',
    'stakeholders': 'an array of { role, interest }',
    'personas': 'an array of { name, description, goals[] }',
    'user-stories': 'an array of { role, action, benefit, acceptanceCriteria[] }',
    'issues': 'an array of { issue, type, impact }',
    'glossary': 'an array of { term, definition }',
    'diagrams': 'an object { analysisModels: { flowchartDiagram?, sequenceDiagram?, entityRelationshipDiagram?, dataFlowDiagram?: { levels: [{ level, title, parentProcessId?, direction?, nodes: [{ id, type, label }], flows: [{ from, to, label }] }], caption, syntaxExplanation }, additionalDiagrams?: [{ type, title, appliesTo?, rationale?, syntaxExplanation?, code, caption? }] }, tbdList[] } — include only the diagram types that best explain this specification (you may omit unused canonical fields and put any fitting Mermaid types in additionalDiagrams)',
    'table': 'an array of structured row objects matching the specified columns',
    'traceability-matrix': 'an array of { sourceReqId, targetReqId, verificationId?, coverageStatus, notes? }',
};

const FIELD_SHAPE = {
    'prose': 'prose string',
    'list': 'array of strings',
    'shell-list': 'array of Volere shell objects { description, rationale, fitCriterion, source }',
    'user-classes': 'array of { userClass, characteristics }',
};

const mergeSectionAttrs = (spec, section) => {
    const map = new Map();
    for (const a of spec?.customAttributes || []) {
        const id = a?.id || a?.key;
        if (id) map.set(id, { ...a, id });
    }
    for (const a of section?.customAttributes || []) {
        const id = a?.id || a?.key;
        if (id) map.set(id, { ...a, id });
    }
    return [...map.values()];
};

const sectionLine = (section, model, spec = {}) => {
    const shape = KIND_SHAPE[section.kind] || 'a string';
    let line = `- "${section.id}" (${section.number}. ${section.title}) — ${shape}.`;
    const prefix = section.idPrefix || spec.idPrefix;
    if (prefix && (section.kind === 'feature-list' || section.kind === 'requirement-group' || section.idPrefix)) {
        line += ` Assign sequential requirement IDs starting with "${prefix}-".`;
    }
    if (section.kind === 'traceability-matrix') {
        line += ` Traceability Matrix${section.sourceSection || section.targetSection ? ` linking "${section.sourceSection || 'upstream'}" -> "${section.targetSection || 'downstream'}"` : ''}.`;
    }
    if (section.guideline) line += ` ${section.guideline}`;
    if (section.kind === 'group' && section.fields) {
        const fields = section.fields
            .map((f) => `    • "${f.id}" (${f.label}) — ${FIELD_SHAPE[f.kind] || 'prose string'}${f.guideline ? `: ${f.guideline}` : ''}`)
            .join('\n');
        line += `\n${fields}`;
    }
    if (section.kind === 'table' && Array.isArray(section.columns) && section.columns.length > 0) {
        const cols = section.columns
            .map((c) => `    • "${c.id || c.key}" (${c.label}, ${c.type || c.kind || 'text'}${(c.enumValues || c.options)?.length ? `: ${(c.enumValues || c.options).join('|')}` : ''}${c.required ? ', required' : ''})`)
            .join('\n');
        line += `\n${cols}`;
    }
    if (section.kind === 'feature-list' || section.kind === 'requirement-group') {
        line += ` ${requirementModelNote(section.requirementModel || model)}`;
        const attrs = mergeSectionAttrs(spec, section);
        if (attrs.length > 0) {
            const extra = attrs
                .map((a) => `${a.id} (${a.type || a.kind || 'text'}${(a.enumValues || a.options)?.length ? `: ${(a.enumValues || a.options).join('|')}` : ''})`)
                .join(', ');
            line += ` Custom fields on each requirement item: ${extra}.`;
        }
    }
    return line;
};

/**
 * @param {object} spec - a format descriptor
 * @param {string[]|null} sectionIds - restrict to a chunk's sections, or null for all
 */
export const buildFormatGuidelines = (spec, sectionIds = null) => {
    const model = spec.requirementModel || 'ieee';
    const sections = sectionIds
        ? spec.sections.filter((s) => sectionIds.includes(s.id))
        : spec.sections;

    const lines = sections.map((s) => sectionLine(s, model, spec)).join('\n');
    const prefixNote = spec.idPrefix ? `\nDefault requirement ID prefix: "${spec.idPrefix}-".` : '';

    return `<format_guidelines format="${spec.name}">
Produce a ${spec.name} document. Return a JSON object whose TOP-LEVEL keys are EXACTLY the
section ids below (plus "projectTitle" and "revisionHistory"). Do not add, rename, or omit keys.${prefixNote}

${requirementModelNote(model)}

SECTIONS:
${lines}
</format_guidelines>`;
};
