/**
 * Frontend mirror of the backend format descriptors (backend/src/formats). One shared shape
 * drives both the results renderer and the DOCX export, so a format is defined once (per side)
 * and every layer stays consistent. Keep in sync with the backend specs.
 */

export type SectionKind =
    | 'prose'
    | 'list'
    | 'group'
    | 'feature-list'
    | 'requirement-group'
    | 'user-classes'
    | 'stakeholders'
    | 'personas'
    | 'user-stories'
    | 'issues'
    | 'glossary'
    | 'diagrams'
    | 'table'
    | 'traceability-matrix';

export type FieldKind = 'prose' | 'list' | 'shell-list' | 'user-classes';

export type TableColumnType = 'text' | 'enum' | 'number' | 'boolean' | 'date' | 'req-ref';

export interface TableColumnSpec {
    id: string;
    label: string;
    type: TableColumnType;
    enumValues?: string[];
    required?: boolean;
    widthWeight?: number;
}

/**
 * Mirrors `backend/src/formats/schemaBuilder.js`. `ieee` requirements are plain strings; the
 * other three are objects and are rendered by the `isShell` branch in format-results.tsx.
 */
export type RequirementModel = 'ieee' | 'iso-29148' | 'volere-shell' | 'story';

export interface FormatField {
    id: string;
    label: string;
    kind: FieldKind;
    guideline?: string;
}

export interface FormatSection {
    id: string;
    number: string;
    title: string;
    kind: SectionKind;
    guideline?: string;
    idPrefix?: string;
    fields?: FormatField[];
    columns?: TableColumnSpec[];
    customAttributes?: TableColumnSpec[];
    requirementModel?: RequirementModel;
    sourceSection?: string;
    targetSection?: string;
    appendix?: boolean;
}

export type CustomAttributeSpec = TableColumnSpec;

export interface FormatSpec {
    id: string;
    name: string;
    description: string;
    tier: 'detailed' | 'light';
    category?: string;
    idPrefix?: string;
    customAttributes?: TableColumnSpec[];
    legacyPipeline?: boolean;
    coverSubtitle: string;
    requirementModel: RequirementModel;
    sections: FormatSection[];
}

export interface SuiteBlueprintNode {
    slotKey: string;
    label: string;
    category: string;
    defaultFormatId: string;
    required: boolean;
    upstreamSlots: string[];
    traceRelation?: string;
}

export interface SuiteBlueprint {
    id: string;
    name: string;
    description: string;
    nodes: SuiteBlueprintNode[];
}

export interface FormatMeta {
    id: string;
    name: string;
    description: string;
    tier: 'detailed' | 'light';
    category?: string;
    idPrefix?: string;
}

/**
 * A structured requirement item. Covers both the Volere shell (rationale + fitCriterion) and
 * the ISO 29148 attribute set (rationale + verificationMethod + source); `description` is the
 * requirement text in both, which is what the renderers key on.
 */
export interface RequirementShell {
    id?: string;
    description: string;
    rationale?: string;
    fitCriterion?: string;
    /** ISO 29148 only: Inspection | Analysis | Demonstration | Test, or TBD when unassigned. */
    verificationMethod?: string;
    source?: string;
    [key: string]: unknown;
}
