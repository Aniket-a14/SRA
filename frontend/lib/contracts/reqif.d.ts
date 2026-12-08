export interface ReqIfRequirementInput {
    reqId?: string;
    sectionTitle?: string;
    sectionId?: string;
    description?: string;
    rationale?: string;
    verificationMethod?: string;
    fitCriterion?: string;
    priority?: string;
    source?: string;
    customAttributes?: Record<string, unknown>;
}

export interface ReqIfRelationInput {
    sourceReqId: string;
    targetReqId: string;
    relationType?: string;
    coverageStatus?: string;
}

export function serializeReqIf(options: {
    identifier?: string;
    projectTitle?: string;
    formatName?: string;
    requirements?: ReqIfRequirementInput[];
    relations?: ReqIfRelationInput[];
    customAttributeKeys?: string[];
}): string;

export function parseReqIf(xmlInput: string): {
    title: string;
    requirements: Array<{
        internalId: string;
        reqId: string;
        sectionTitle: string;
        description: string;
        rationale: string;
        verificationMethod: string;
        fitCriterion: string;
        priority: string;
        source: string;
        attributes: Record<string, string>;
    }>;
    relations: Array<{
        sourceReqId: string;
        targetReqId: string;
        relationType: string;
    }>;
};
