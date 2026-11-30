import * as Y from 'yjs';

export const COLLAB_CONTRACT_VERSION: number;
export type ProjectRole = 'OWNER' | 'EDITOR' | 'VIEWER';
export const PROJECT_ROLES: readonly ProjectRole[];
export const ROLE_RANK: Record<ProjectRole, number>;
export function hasMinimumRole(heldRole: string | null | undefined, requiredRole?: ProjectRole): boolean;

export const COLLAB_LIMITS: {
    readonly MAX_UPDATE_BYTES: number;
    readonly MAX_DOC_STATE_BYTES: number;
    readonly MAX_PROSE_CHARS: number;
    readonly MAX_COLLECTION_ITEMS: number;
    readonly PRESENCE_TTL_SEC: number;
    readonly STREAM_ROTATE_MIN_MS: number;
    readonly STREAM_ROTATE_MAX_MS: number;
};

export function uint8ToBase64(bytes: Uint8Array): string;
export function base64ToUint8(encoded: string): Uint8Array;
export function formatSortKey(index: number): string;
export function sortKeyBetween(prevKey?: string, nextKey?: string): string;
export function computeMinimalTextDelta(oldText: string, newText: string): {
    index: number;
    deleteCount: number;
    insertText: string;
} | null;
export function applyTextDiffToYText(doc: Y.Doc, yText: Y.Text, nextValue: string, origin?: unknown): boolean;
export function sortCollectionEntries(collectionMap: Y.Map<unknown> | unknown): Array<{
    id: string;
    sortKey: string;
    record: Y.Map<unknown>;
}>;
export function hydrateYDocFromResultJson(
    doc: Y.Doc,
    resultJson?: Record<string, unknown>,
    explicitFormatId?: string | null,
    origin?: unknown,
): Y.Doc;
export function yDocToResultJson<T extends Record<string, unknown> = Record<string, unknown>>(
    doc: Y.Doc,
    baseResultJson?: T,
    explicitFormatId?: string | null,
): T;
export function applyChangedResultSectionsToYDoc(
    doc: Y.Doc,
    baselineJson?: Record<string, unknown>,
    updatedJson?: Record<string, unknown>,
    explicitFormatId?: string | null,
    origin?: unknown,
): boolean;
export function addCollectionRecord(
    doc: Y.Doc,
    collectionMap: Y.Map<unknown>,
    itemType: string,
    initialFields?: Record<string, unknown> | string,
    origin?: unknown,
): string;
export function deleteCollectionRecord(
    doc: Y.Doc,
    collectionMap: Y.Map<unknown>,
    recordId: string,
    origin?: unknown,
): boolean;
export function validateAndApplyUntrustedUpdate(
    currentStateBytes: Uint8Array | null | undefined,
    incomingUpdateBytes: Uint8Array,
    baseResultJson?: Record<string, unknown>,
    explicitFormatId?: string | null,
): {
    doc: Y.Doc;
    stateBytes: Uint8Array;
    stateVector: Uint8Array;
    projectedResultJson: Record<string, unknown>;
};
