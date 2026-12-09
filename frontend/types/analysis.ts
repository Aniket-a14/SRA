import type { DFDInput } from "@/components/DFDViewer";
import type { CliTraceability } from "@/components/analysis/cli-traceability-panel";

export interface RevisionHistoryItem {
    version: string;
    date: string;
    description: string;
    author: string;
}

export interface Introduction {
    projectName?: string;
    purpose: string;
    documentConventions: string;
    productScope: string;
    intendedAudience: string;
    references: string[];
}

export interface UserCharacteristic {
    userClass: string;
    characteristics: string;
}

export interface UserStory {
    role: string;
    feature: string;
    benefit: string;
    story: string;
}

export interface OverallDescription {
    productPerspective: string;
    productFunctions: string[];
    userClassesAndCharacteristics: UserCharacteristic[];
    operatingEnvironment: string;
    designAndImplementationConstraints: string[];
    userDocumentation: string[];
    assumptionsAndDependencies: string[];
}

export interface ExternalInterfaceRequirements {
    userInterfaces: string;
    hardwareInterfaces: string;
    softwareInterfaces: string;
    communicationsInterfaces: string;
}

export interface Requirement {
    id: string;
    description: string;
    metadata?: {
        verification_status?: 'DRAFT_AI' | 'APPROVED_HUMAN' | 'REJECTED_HUMAN';
        verifiedBy?: string;
        verifiedAt?: string;
    };
}

export interface SystemFeature {
    id?: string;
    name: string;
    description: string;
    stimulusResponseSequences: string[];
    functionalRequirements: (string | Requirement)[];
    // CLI Verification Fields
    status?: 'pending' | 'verified' | 'failed';
    verification_files?: string[];
}

export interface NonFunctionalRequirements {
    performanceRequirements: string[];
    safetyRequirements: string[];
    securityRequirements: string[];
    softwareQualityAttributes: string[];
    businessRules: string[];
}

export interface GlossaryItem {
    term: string;
    definition: string;
}

export interface Diagram {
    code: string;
    caption: string;
    syntaxExplanation?: string;
}

/**
 * AI-selected diagram: the model picks the Mermaid type that best fits a given feature/URS
 * (state, class, journey, gantt, mindmap, timeline, …) rather than being limited to the
 * canonical flowchart/sequence/ERD triad.
 */
export interface DynamicDiagram {
    type: string;
    title: string;
    appliesTo?: string;
    rationale?: string;
    syntaxExplanation?: string;
    code: string;
    caption?: string;
}

export interface AnalysisModels {
    flowchartDiagram?: Diagram | string;
    sequenceDiagram?: Diagram | string;
    entityRelationshipDiagram?: Diagram | string;
    additionalDiagrams?: DynamicDiagram[];
    // Real shape produced by DFD generation is DFDInput's { dfd_level_0, dfd_level_1 }
    // (see DFDViewer.tsx) plus a caption/syntaxExplanation merged in alongside it — not
    // the { level0, level1, caption } shape this used to declare, which nothing actually
    // read (bridged everywhere with `as any` instead of being caught here).
    dataFlowDiagram?: (DFDInput & { caption?: string; syntaxExplanation?: string }) | Diagram | string;
}

export interface ValidationIssue {
    id: string;
    severity: 'critical' | 'warning' | 'info';
    message?: string; // Legacy support
    title?: string;
    description?: string;
    section?: string;
    section_id?: string;
    conflict_type?: 'HARD_CONFLICT' | 'SOFT_DRIFT' | 'NONE'; // From prompt
    suggested_fix?: string;
}

export interface Appendices {
    analysisModels: AnalysisModels;
    tbdList: string[];
}

export interface AnalysisResult {
    // Which SRS format this document was generated in (absent/ieee830 = classic IEEE shape).
    formatId?: string;
    formatName?: string;
    // New IEEE Structure
    projectTitle: string;
    revisionHistory?: RevisionHistoryItem[];
    introduction: Introduction;
    overallDescription: OverallDescription;
    externalInterfaceRequirements: ExternalInterfaceRequirements;
    systemFeatures: SystemFeature[];
    nonFunctionalRequirements: NonFunctionalRequirements;
    otherRequirements: string[];
    glossary: GlossaryItem[];
    appendices: Appendices;

    // Legacy / Auxiliary fields
    missingLogic?: string[];
    contradictions?: string[];
    qualityAudit?: {
        score: number
        issues: string[]
        ieeeCompliance?: {
            status: string;
            missingSections?: string[];
            standardAdherence?: string;
        }
    }
}

export interface Analysis extends AnalysisResult {
    id: string
    userId: string
    resultQuality?: string
    qualityGateStatus?: string
    needsWorkReasons?: string[]
    knowledgeChunks?: unknown[]
    inputText?: string
    resultJson?: AnalysisResult
    version: number
    isFinalized?: boolean
    title?: string
    createdAt: string
    updatedAt?: string
    rootId: string | null
    parentId: string | null
    projectId?: string
    metadata?: {
        status?: 'DRAFT' | 'VALIDATING' | 'VALIDATED' | 'NEEDS_FIX' | 'COMPLETED'
        draftData?: Record<string, unknown> | null
        validationResult?: {
            timestamp?: Date | string
            issues: ValidationIssue[]
            /**
             * The verdict, or SERVICE_ERROR when the check could not run at all. The two are
             * not interchangeable: SERVICE_ERROR carries no opinion about the brief, so it
             * must not be rendered as findings or used to gate generation.
             */
            validation_status?: 'PASS' | 'FAIL' | 'CLARIFICATION_REQUIRED' | 'SERVICE_ERROR'
            service_error?: { title?: string; message?: string }
            clarification_questions?: string[]
        }
        recheckRequired?: boolean
        trigger?: string
        source?: string
        optimized?: boolean
        reusedFrom?: string
        ragSources?: string[]
        promptSettings?: Record<string, unknown> | null
        /** Implementation traceability written by `sra push`; see CliTraceabilityPanel. */
        cliTraceability?: CliTraceability
        /** Written by the pipeline's failure path — a checkpoint survives, so resume can skip
         *  the stages already paid for rather than starting the run over. */
        resumable?: boolean
        failedStage?: string
        failureReason?: string
        userFriendlyError?: string
        isPartial?: boolean
    }
    reusedFrom?: string
    promptSettings?: Record<string, unknown> | null
    suiteId?: string | null
    suiteSlotKey?: string | null
    documentCategory?: string | null
    myRole?: string
    capabilities?: {
        canView?: boolean
        canEditContent?: boolean
        canFinalize?: boolean
        canDeleteAnalysis?: boolean
    }
    status?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'DRAFT' | 'VALIDATING' | 'VALIDATED' | 'NEEDS_FIX'
}

export interface StartAnalysisInput {
    text: string;
    projectId?: string | null;
    parentId?: string;
    rootId?: string;
    settings?: {
        profile?: string;
        depth?: number;
        strictness?: number;
        modelProvider?: string;
        modelName?: string;
        format?: string;
        allowModelFallback?: boolean;
        fallbackModels?: Array<{
            modelProvider: string;
            modelName: string;
        }>;
    }
    srsData?: {
        details?: {
            projectName?: { content?: string };
            fullDescription?: { content?: string };
        };
        metadata?: Record<string, unknown>;
    };
    draft?: boolean;
    validationResult?: {
        validation_status: string;
        issues?: ValidationIssue[];
        clarification_questions?: string[];
    };
}

export interface UpdateAnalysisInput {
    revisionHistory?: RevisionHistoryItem[];
    introduction?: Introduction;
    overallDescription?: OverallDescription;
    externalInterfaceRequirements?: ExternalInterfaceRequirements;
    systemFeatures?: SystemFeature[];
    nonFunctionalRequirements?: NonFunctionalRequirements;
    otherRequirements?: string[];
    glossary?: GlossaryItem[];
    appendices?: Appendices;
    missingLogic?: string[];
    contradictions?: string[];
    qualityAudit?: {
        score: number
        issues: string[]
        ieeeCompliance?: {
            status: string;
            missingSections?: string[];
            standardAdherence?: string;
        }
    }
    metadata?: Record<string, unknown>;
    inPlace?: boolean;
    skipAlignment?: boolean;
    expectedVersion?: number;
    expectedContentRevision?: number;

}
