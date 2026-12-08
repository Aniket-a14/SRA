export function sanitizeSpreadsheetCell(value: unknown): string;
export function normalizeImportedCell(value: unknown): string;
export function serializeDelimitedTable(
    headers?: string[],
    rows?: Array<unknown[] | Record<string, unknown>>,
    options?: { delimiter?: "," | "\t"; bom?: boolean }
): string;
export function parseDelimitedTable(
    text: string,
    options?: { delimiter?: "," | "\t" }
): { headers: string[]; rows: string[][]; records: Record<string, string>[] };
