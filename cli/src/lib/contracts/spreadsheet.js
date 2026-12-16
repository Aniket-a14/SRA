// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
/**
 * Pure RFC-4180 CSV/TSV & Spreadsheet Security Helpers (@sra/contracts).
 * Shared across backend, frontend, and CLI to keep formula-injection neutralization
 * and CSV serialization/parsing deterministic across every environment.
 */

const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;

/**
 * Neutralize CSV/Excel DDE formula injection on scalar cell values by prefixing a
 * single apostrophe when exported as text into spreadsheet formats.
 */
export function sanitizeSpreadsheetCell(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean' || typeof value === 'number') return String(value);
    const str = String(value);
    if (FORMULA_TRIGGER_RE.test(str)) {
        return `'${str}`;
    }
    return str;
}

/**
 * Remove our single-apostrophe formula-escape guard only when an imported spreadsheet
 * cell clearly carries a prefixed formula/number guard or control prefix.
 */
export function normalizeImportedCell(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'object' && 'text' in value) return String(value.text ?? '').trim();
    if (typeof value === 'object' && Array.isArray(value.richText)) {
        return value.richText.map((part) => part?.text || '').join('').trim();
    }
    if (typeof value === 'object' && 'result' in value) {
        return String(value.result ?? '').trim();
    }
    const str = String(value).trim();
    if (str.startsWith("'") && FORMULA_TRIGGER_RE.test(str.slice(1))) {
        return str.slice(1);
    }
    return str;
}

/**
 * Serialize a 2D array of rows into RFC-4180 CSV or TSV with UTF-8 BOM option
 * and formula-injection neutralization.
 */
export function serializeDelimitedTable(headers = [], rows = [], options = {}) {
    const delimiter = options.delimiter === '\t' ? '\t' : ',';
    const includeBom = options.bom !== false;

    const formatCell = (raw) => {
        const safe = sanitizeSpreadsheetCell(raw);
        if (
            safe.includes(delimiter)
            || safe.includes('"')
            || safe.includes('\n')
            || safe.includes('\r')
        ) {
            return `"${safe.replace(/"/g, '""')}"`;
        }
        return safe;
    };

    const lines = [];
    if (Array.isArray(headers) && headers.length > 0) {
        lines.push(headers.map(formatCell).join(delimiter));
    }
    for (const row of Array.isArray(rows) ? rows : []) {
        const cells = Array.isArray(row)
            ? row
            : headers.map((header) => (row && typeof row === 'object' ? row[header] ?? '' : ''));
        lines.push(cells.map(formatCell).join(delimiter));
    }

    const body = lines.join('\r\n');
    return includeBom ? `\uFEFF${body}` : body;
}

/** Pick the separator that occurs most often outside quotes on the header line. */
function detectDelimiter(raw) {
    const counts = { ',': 0, '\t': 0, ';': 0 };
    let inQuotes = false;
    for (const ch of raw) {
        if (ch === '"') inQuotes = !inQuotes;
        else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
        else if (!inQuotes && ch in counts) counts[ch] += 1;
    }
    return Object.keys(counts).reduce((best, ch) => (counts[ch] > counts[best] ? ch : best), ',');
}

/**
 * Streaming-safe RFC-4180 CSV/TSV parser supporting quoted newlines, escaped quotes,
 * and optional UTF-8 BOM stripping. Auto-detects tab vs comma when delimiter is omitted.
 */
export function parseDelimitedTable(text, options = {}) {
    const raw = String(text ?? '').replace(/^\uFEFF/, '');
    if (!raw.trim()) return { headers: [], rows: [], records: [] };

    const delimiter = options.delimiter || detectDelimiter(raw);

    const parsedRows = [];
    let currentRow = [];
    let currentCell = '';
    let inQuotes = false;

    for (let i = 0; i < raw.length; i += 1) {
        const ch = raw[i];
        const next = raw[i + 1];

        if (inQuotes) {
            if (ch === '"' && next === '"') {
                currentCell += '"';
                i += 1;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                currentCell += ch;
            }
            continue;
        }

        if (ch === '"' && currentCell.trim() === '') {
            // A quote opens a quoted field only at its start; mid-field it is text (12" bracket).
            inQuotes = true;
            currentCell = '';
        } else if (ch === delimiter) {
            currentRow.push(normalizeImportedCell(currentCell));
            currentCell = '';
        } else if (ch === '\r' && next === '\n') {
            currentRow.push(normalizeImportedCell(currentCell));
            if (currentRow.some((cell) => cell !== '')) parsedRows.push(currentRow);
            currentRow = [];
            currentCell = '';
            i += 1;
        } else if (ch === '\n' || ch === '\r') {
            currentRow.push(normalizeImportedCell(currentCell));
            if (currentRow.some((cell) => cell !== '')) parsedRows.push(currentRow);
            currentRow = [];
            currentCell = '';
        } else {
            currentCell += ch;
        }
    }

    if (inQuotes) {
        const error = new Error('Malformed CSV/TSV: a quoted field is never closed');
        error.statusCode = 400;
        throw error;
    }

    currentRow.push(normalizeImportedCell(currentCell));
    if (currentRow.some((cell) => cell !== '')) {
        parsedRows.push(currentRow);
    }

    if (parsedRows.length === 0) return { headers: [], rows: [], records: [] };

    const headers = parsedRows[0].map((h, idx) => h || `column_${idx + 1}`);
    const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
    const dataRows = parsedRows.slice(1);
    const records = dataRows.map((cells) => {
        const record = {};
        headers.forEach((header, idx) => {
            if (forbidden.has(header)) return;
            record[header] = cells[idx] ?? '';
        });
        return record;
    });

    return { headers, rows: dataRows, records };
}
