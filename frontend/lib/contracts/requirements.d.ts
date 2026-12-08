export interface CanonicalRequirementItem {
    reqId: string;
    sectionId: string;
    sectionTitle: string;
    groupId: string | null;
    groupName: string;
    groupIndex: number | null;
    kind: string;
    category: string;
    text: string;
    rationale: string | null;
    fitCriterion: string | null;
    verificationMethod: string | null;
    acceptanceCriteria: string[];
    priority: string | null;
}

export function fnv1aHex(input: string): string;
export function extractEmbeddedReqId(text: string): string | null;
export function deterministicReqId(prefix: string, text: string, scopeKey?: string): string;
export function requirementToText(item: unknown, options?: { asStored?: boolean }): string;
export function userStoryParts(story?: unknown): { role: string; action: string; benefit: string };
export function extractCanonicalRequirements(resultJson: unknown, formatSpec?: unknown): CanonicalRequirementItem[];
export function buildTraceabilitySkeleton(resultJson: unknown, formatSpec?: unknown): Record<string, unknown>;
