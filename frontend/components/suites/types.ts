export interface SuiteSlotState {
    slotKey: string;
    label: string;
    category: string;
    formatId: string;
    templateId?: string | null;
    upstreamSlots?: string[];
    traceRelation?: string;
    status: string;
    analysisId: string | null;
    analysisTitle?: string | null;
    version?: number | null;
    resultQuality?: string | null;
    error?: string | null;
    metadata?: { scaffold?: boolean; [key: string]: unknown } | null;
}

export interface SuiteTraceLink {
    id: string;
    upstreamAnalysisId: string;
    upstreamReqId: string;
    downstreamAnalysisId: string;
    downstreamReqId: string;
    sourceReqId?: string;
    targetReqId?: string;
    relationType: string;
    isSuspect: boolean;
    suspectReason?: string | null;
}

export interface SuiteDocumentRecord {
    id: string;
    title: string;
    suiteSlotKey: string | null;
    documentCategory: string | null;
    status?: string | null;
    version: number;
    createdAt?: string | null;
    updatedAt?: string | null;
    resultQuality?: string | null;
    metadata?: { scaffold?: boolean; [key: string]: unknown } | null;
    resultJson: Record<string, unknown> | null;
}

export interface SuiteChainRun {
    id: string;
    status: "RUNNING" | "COMPLETED" | "PARTIAL" | "FAILED";
    mode?: string;
    targetSlotKeys?: string[];
    startedAt?: string;
    completedAt?: string;
}

export interface SuiteDetail {
    id: string;
    name: string;
    description: string | null;
    organizationId?: string | null;
    projectId?: string | null;
    project?: { id: string; name: string } | null;
    nodesJson?: {
        blueprintSlug?: string;
        systemBrief?: string;
        slots?: SuiteSlotState[];
        chainRun?: SuiteChainRun | null;
    } | null;
    chainRun?: SuiteChainRun | null;
    slots: SuiteSlotState[];
    documents: SuiteDocumentRecord[];
    traces: SuiteTraceLink[];
    suspectCount: number;
}

export interface SuiteSummary {
    id: string;
    name: string;
    description: string | null;
    organizationId?: string | null;
    projectId?: string | null;
    updatedAt: string;
    project?: { id: string; name: string } | null;
    nodesJson?: {
        blueprintSlug?: string;
        slots?: Array<{
            slotKey: string;
            label: string;
            category: string;
            status?: string;
            analysisId?: string | null;
        }>;
        chainRun?: SuiteChainRun | null;
    } | null;
    _count?: {
        documents: number;
        traces: number;
    };
}

export interface BlueprintNode {
    slotKey: string;
    label?: string;
    title?: string;
    category: string;
    defaultFormatId?: string;
    templateId?: string;
    upstreamSlots?: string[];
    dependsOn?: string[];
    traceRelation?: string;
    required?: boolean;
}

export interface BlueprintItem {
    id: string;
    slug?: string;
    name: string;
    description?: string;
    scope?: string;
    nodes?: BlueprintNode[];
    documentsJson?: BlueprintNode[];
}
