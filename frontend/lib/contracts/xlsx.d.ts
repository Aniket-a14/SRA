export interface XlsxColumn {
    key: string;
    header?: string;
    width?: number;
    enumValues?: string[];
    preserveRaw?: boolean;
}

export interface XlsxSheetInput {
    name: string;
    hidden?: boolean;
    freezeHeader?: boolean;
    columns?: XlsxColumn[];
    rows?: Array<Record<string, unknown> | unknown[]>;
}

export interface ParsedXlsxSheet {
    name: string;
    hidden: boolean;
    headers: string[];
    records: Record<string, string>[];
    rawRows: string[][];
}

export function colIndexToLetter(zeroBasedIndex: number): string;
export function cellRefToColIndex(ref: string): number;
export function buildXlsxWorkbook(sheets: XlsxSheetInput[]): Uint8Array;
export function parseXlsxWorkbook(
    buffer: Uint8Array | ArrayBuffer,
    options?: { inflateRaw?: (payload: Uint8Array, uncompressedSize: number) => Promise<Uint8Array> | Uint8Array }
): Promise<{ sheets: ParsedXlsxSheet[] }>;
