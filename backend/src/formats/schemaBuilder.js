import { SchemaType } from '@google/generative-ai';
import { DFDAnalysisModelSchema } from '../utils/aiSchemas.js';

const STR = { type: SchemaType.STRING };
const STR_ARRAY = { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } };

const diagramObject = {
    type: SchemaType.OBJECT,
    properties: { syntaxExplanation: STR, code: STR, caption: STR },
};

const additionalDiagrams = {
    type: SchemaType.ARRAY,
    description: 'AI-selected diagrams: for each key feature/URS, the most fitting Mermaid type.',
    items: {
        type: SchemaType.OBJECT,
        properties: { type: STR, title: STR, appliesTo: STR, code: STR, caption: STR },
        required: ['type', 'title', 'code'],
    },
};

const DIAGRAMS_SCHEMA = {
    type: SchemaType.OBJECT,
    properties: {
        analysisModels: {
            type: SchemaType.OBJECT,
            properties: {
                flowchartDiagram: diagramObject,
                sequenceDiagram: diagramObject,
                entityRelationshipDiagram: diagramObject,
                dataFlowDiagram: DFDAnalysisModelSchema,
                additionalDiagrams,
            },
        },
        tbdList: STR_ARRAY,
    },
};

/**
 * The verification methods ISO/IEC/IEEE 29148:2018 recognises. Exported because the prompt
 * guideline, the post-generation normaliser and the tests must all agree on the same four.
 */
export const VERIFICATION_METHODS = ['Inspection', 'Analysis', 'Demonstration', 'Test'];

const applyCustomAttributeProps = (properties, required, customAttributes = []) => {
    for (const attr of Array.isArray(customAttributes) ? customAttributes : []) {
        const attrId = attr?.id || attr?.key;
        if (!attrId) continue;
        const attrType = attr.type || attr.kind;
        const opts = Array.isArray(attr.enumValues) ? attr.enumValues : attr.options;
        if (attrType === 'boolean') {
            properties[attrId] = { type: SchemaType.BOOLEAN, description: attr.label || attrId };
        } else if (attrType === 'number') {
            properties[attrId] = { type: SchemaType.NUMBER, description: attr.label || attrId };
        } else if (attrType === 'enum' && Array.isArray(opts) && opts.length > 0) {
            properties[attrId] = {
                type: SchemaType.STRING,
                description: `${attr.label || attrId}. Must be one of: ${opts.join(', ')}.`,
            };
        } else {
            properties[attrId] = { type: SchemaType.STRING, description: attr.label || attrId };
        }
        if (attr.required && !required.includes(attrId)) {
            required.push(attrId);
        }
    }
};

/** A single requirement item, shaped by the format's requirement model and optional customAttributes. */
const requirementItemSchema = (model, customAttributes = []) => {
    if (model === 'iso-29148') {
        const properties = {
            id: STR,
            description: { type: SchemaType.STRING, description: 'The atomic "The system shall …" requirement statement.' },
            rationale: { type: SchemaType.STRING, description: 'Why this requirement exists — recoverable intent for whoever changes it later.' },
            verificationMethod: {
                type: SchemaType.STRING,
                description: `How compliance is confirmed. Exactly one of: ${VERIFICATION_METHODS.join(', ')}.`,
            },
            source: { type: SchemaType.STRING, description: 'The stakeholder need or input statement this derives from.' },
        };
        const required = ['description', 'verificationMethod'];
        applyCustomAttributeProps(properties, required, customAttributes);
        return {
            type: SchemaType.OBJECT,
            properties,
            required,
        };
    }
    if (model === 'volere-shell') {
        const properties = {
            id: STR,
            description: STR,
            rationale: { type: SchemaType.STRING, description: 'Why this requirement exists.' },
            fitCriterion: { type: SchemaType.STRING, description: 'Measurable acceptance test for the requirement.' },
            source: STR,
        };
        const required = ['description', 'fitCriterion'];
        applyCustomAttributeProps(properties, required, customAttributes);
        return {
            type: SchemaType.OBJECT,
            properties,
            required,
        };
    }
    if (Array.isArray(customAttributes) && customAttributes.length > 0) {
        const properties = { id: STR, description: STR };
        const required = ['description'];
        applyCustomAttributeProps(properties, required, customAttributes);
        return { type: SchemaType.OBJECT, properties, required };
    }
    // 'ieee' / default → atomic "The system shall…" string.
    return STR;
};

const shellListSchema = () => ({ type: SchemaType.ARRAY, items: requirementItemSchema('volere-shell') });

const featureListSchema = (requirementModel, customAttributes = []) => ({
    type: SchemaType.ARRAY,
    items: {
        type: SchemaType.OBJECT,
        properties: {
            name: STR,
            description: STR,
            stimulusResponseSequences: STR_ARRAY,
            functionalRequirements: { type: SchemaType.ARRAY, items: requirementItemSchema(requirementModel, customAttributes) },
        },
        required: ['name', 'description', 'functionalRequirements'],
    },
});

const tableSchema = (section) => {
    const properties = {};
    const required = [];
    applyCustomAttributeProps(properties, required, section?.columns || []);
    if (Object.keys(properties).length === 0) {
        properties.item = STR;
    }
    return {
        type: SchemaType.ARRAY,
        items: {
            type: SchemaType.OBJECT,
            properties,
            ...(required.length ? { required } : {}),
        },
    };
};

const traceabilityMatrixSchema = {
    type: SchemaType.ARRAY,
    items: {
        type: SchemaType.OBJECT,
        properties: {
            sourceReqId: STR,
            targetReqId: STR,
            verificationId: STR,
            coverageStatus: { type: SchemaType.STRING, description: 'Covered | Partial | Pending | Suspect' },
            notes: STR,
        },
        required: ['sourceReqId', 'targetReqId', 'coverageStatus'],
    },
};

const userClassesSchema = {
    type: SchemaType.ARRAY,
    items: {
        type: SchemaType.OBJECT,
        properties: {
            userClass: { type: SchemaType.STRING, description: 'Short user class name.' },
            characteristics: { type: SchemaType.STRING, description: 'Concise summary of user responsibilities and technical level.' },
        },
        required: ['userClass', 'characteristics'],
    },
};

const stakeholdersSchema = {
    type: SchemaType.ARRAY,
    items: {
        type: SchemaType.OBJECT,
        properties: {
            role: { type: SchemaType.STRING, description: 'Short stakeholder role or title.' },
            interest: { type: SchemaType.STRING, description: 'Primary concern, goal, or stake in the system.' },
        },
        required: ['role', 'interest'],
    },
};

const personasSchema = {
    type: SchemaType.ARRAY,
    items: {
        type: SchemaType.OBJECT,
        properties: {
            name: { type: SchemaType.STRING, description: 'Short persona name and role (3-6 words).' },
            description: { type: SchemaType.STRING, description: 'One or two sentence persona summary.' },
            goals: STR_ARRAY,
        },
        required: ['name', 'description', 'goals'],
    },
};

const userStoriesSchema = {
    type: SchemaType.ARRAY,
    items: {
        type: SchemaType.OBJECT,
        properties: { id: STR, role: STR, action: STR, benefit: STR, acceptanceCriteria: STR_ARRAY },
        required: ['role', 'action', 'benefit'],
    },
};

const issuesSchema = {
    type: SchemaType.ARRAY,
    items: { type: SchemaType.OBJECT, properties: { issue: STR, type: STR, impact: STR }, required: ['issue'] },
};

const glossarySchema = {
    type: SchemaType.ARRAY,
    items: {
        type: SchemaType.OBJECT,
        properties: {
            term: { type: SchemaType.STRING, description: 'Domain term or acronym.' },
            definition: { type: SchemaType.STRING, description: 'Clear, concise single-sentence definition.' },
        },
        required: ['term', 'definition'],
    },
};

const fieldSchema = (field) => {
    switch (field.kind) {
        case 'list': return STR_ARRAY;
        case 'shell-list': return shellListSchema();
        case 'user-classes': return userClassesSchema;
        case 'prose':
        default: return STR;
    }
};

const groupSchema = (section) => {
    const properties = {};
    const required = [];
    for (const field of section.fields || []) {
        properties[field.id] = fieldSchema(field);
        required.push(field.id);
    }
    return { type: SchemaType.OBJECT, properties, ...(required.length ? { required } : {}) };
};

const mergeCustomAttrs = (spec, section) => {
    const map = new Map();
    for (const a of spec?.customAttributes || []) {
        const key = a?.id || a?.key;
        if (key) map.set(key, a);
    }
    for (const a of section?.customAttributes || []) {
        const key = a?.id || a?.key;
        if (key) map.set(key, a);
    }
    return [...map.values()];
};

/** Map one section descriptor to its Gemini schema fragment. */
const sectionSchema = (section, spec) => {
    const model = section.requirementModel || spec.requirementModel || 'ieee';
    const customAttrs = mergeCustomAttrs(spec, section);
    switch (section.kind) {
        case 'prose': return STR;
        case 'list': return STR_ARRAY;
        case 'group': return groupSchema(section);
        case 'feature-list': return featureListSchema(model, customAttrs);
        case 'requirement-group': return { type: SchemaType.ARRAY, items: requirementItemSchema(model, customAttrs) };
        case 'user-classes': return userClassesSchema;
        case 'stakeholders': return stakeholdersSchema;
        case 'personas': return personasSchema;
        case 'user-stories': return userStoriesSchema;
        case 'issues': return issuesSchema;
        case 'glossary': return glossarySchema;
        case 'diagrams': return DIAGRAMS_SCHEMA;
        case 'table': return tableSchema(section);
        case 'traceability-matrix': return traceabilityMatrixSchema;
        default: return STR;
    }
};

/**
 * Build a Gemini responseSchema for a format, optionally restricted to a subset of section
 * ids (used for chunked generation). Always includes projectTitle + revisionHistory.
 *
 * @param {object} spec - a format descriptor
 * @param {string[]|null} sectionIds - restrict to these section ids, or null for all
 */
export const buildFormatSchema = (spec, sectionIds = null) => {
    const properties = {
        projectTitle: STR,
        revisionHistory: {
            type: SchemaType.ARRAY,
            items: {
                type: SchemaType.OBJECT,
                properties: { version: STR, date: STR, description: STR, author: STR },
                required: ['version', 'description'],
            },
        },
    };
    const required = ['projectTitle'];

    const sections = sectionIds
        ? spec.sections.filter((s) => sectionIds.includes(s.id))
        : spec.sections;

    for (const section of sections) {
        properties[section.id] = sectionSchema(section, spec);
        if (Array.isArray(sectionIds) && sectionIds.includes(section.id)) {
            required.push(section.id);
        }
    }

    return {
        type: SchemaType.OBJECT,
        description: `${spec.name} specification document.`,
        properties,
        required,
    };
};
