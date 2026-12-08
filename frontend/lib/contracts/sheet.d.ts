import type { ReqIfRelationInput, ReqIfRequirementInput } from "./reqif";
import type { XlsxColumn, XlsxSheetInput } from "./xlsx";

export const ROW_KEY_HEADER: string;
export const MATRIX_SHEET_NAME: string;

export function collectCustomAttributes(spec: unknown): Array<{ id: string; label?: string; type?: string; enumValues?: string[] }>;

export function buildRequirementSheet(
    doc: unknown,
    spec: unknown,
    options?: { includeTables?: boolean },
): { columns: XlsxColumn[]; rows: Array<Record<string, unknown>> };

export function buildSpecSheets(doc: unknown, spec: unknown): XlsxSheetInput[];

export function buildReqIfPayload(
    doc: unknown,
    spec: unknown,
): { requirements: ReqIfRequirementInput[]; relations: ReqIfRelationInput[]; customAttributeKeys: string[] };

export function reqIfToRecords(parsed: unknown): Array<Record<string, string>>;

export interface SheetMergeChange {
    reqId: string;
    sectionId: string;
    field?: string;
    before?: string;
    after?: string;
    description?: string;
}

export function mergeSheetRecords(
    doc: unknown,
    spec: unknown,
    input?: { rows?: Array<Record<string, unknown>>; tables?: Array<{ name: string; records: Array<Record<string, unknown>> }>; append?: boolean },
): {
    doc: Record<string, unknown>;
    added: SheetMergeChange[];
    modified: SheetMergeChange[];
    unapplied: Array<{ reqId: string; field: string; reason: string }>;
};
