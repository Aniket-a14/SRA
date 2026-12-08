// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
import { normalizeImportedCell, sanitizeSpreadsheetCell } from './spreadsheet.js';

const XLSX_LIMITS = Object.freeze({
    MAX_ARCHIVE_BYTES: 20 * 1024 * 1024,
    MAX_ENTRIES: 256,
    MAX_ENTRY_UNCOMPRESSED_BYTES: 10 * 1024 * 1024,
    MAX_TOTAL_UNCOMPRESSED_BYTES: 40 * 1024 * 1024,
    MAX_COMPRESSION_RATIO: 100
});

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
        crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function stripInvalidXmlChars(raw) {
    const str = String(raw ?? '');
    let out = '';
    for (let i = 0; i < str.length; i++) {
        const c = str.codePointAt(i);
        if (c > 0xffff) i++;
        if (
            c === 0x09 || c === 0x0a || c === 0x0d ||
            (c >= 0x20 && c <= 0xd7ff) ||
            (c >= 0xe000 && c <= 0xfffd) ||
            (c >= 0x10000 && c <= 0x10ffff)
        ) {
            out += String.fromCodePoint(c);
        }
    }
    return out;
}

const xmlEscape = (value) => stripInvalidXmlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const safeCodePoint = (cp) => (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '');

const xmlUnescape = (value) => String(value ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&amp;/g, '&');

export function colIndexToLetter(zeroBasedIndex) {
    let n = zeroBasedIndex + 1;
    let out = '';
    while (n > 0) {
        const rem = (n - 1) % 26;
        out = String.fromCharCode(65 + rem) + out;
        n = Math.floor((n - 1) / 26);
    }
    return out;
}

export function cellRefToColIndex(ref) {
    const match = /^([A-Z]+)\d+$/i.exec(String(ref || '').trim());
    if (!match) return -1;
    const letters = match[1].toUpperCase();
    let idx = 0;
    for (let i = 0; i < letters.length; i++) {
        idx = idx * 26 + (letters.charCodeAt(i) - 64);
    }
    return idx - 1;
}

function sanitizeSheetName(name, usedNames) {
    let base = String(name || 'Sheet')
        .replace(/[\\/*?:[\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 31) || 'Sheet';
    if (!usedNames.has(base.toLowerCase())) {
        usedNames.add(base.toLowerCase());
        return base;
    }
    let counter = 2;
    while (counter < 100) {
        const suffix = ` (${counter})`;
        const candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
        if (!usedNames.has(candidate.toLowerCase())) {
            usedNames.add(candidate.toLowerCase());
            return candidate;
        }
        counter++;
    }
    return `${base.slice(0, 26)}_${Math.floor(Math.random() * 999)}`;
}

function buildWorksheetXml(sheet) {
    const columns = Array.isArray(sheet.columns) && sheet.columns.length > 0
        ? sheet.columns
        : inferColumnsFromRows(sheet.rows || []);
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    const freezeHeader = sheet.freezeHeader !== false;

    const colsXml = columns.map((col, idx) => {
        const width = Math.min(Math.max(Number(col.width) || 24, 10), 65);
        return `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`;
    }).join('');

    const rowXmlParts = [];

    // Header row (Row 1)
    if (columns.length > 0) {
        const headerCells = columns.map((col, cIdx) => {
            const ref = `${colIndexToLetter(cIdx)}1`;
            return `<c r="${ref}" t="inlineStr" s="1"><is><t>${xmlEscape(sanitizeSpreadsheetCell(col.header || col.key))}</t></is></c>`;
        }).join('');
        rowXmlParts.push(`<row r="1" ht="22" customHeight="1">${headerCells}</row>`);
    }

    // Data rows (Row 2+)
    rows.forEach((rowObj, rIdx) => {
        const rowNum = rIdx + 2;
        const cells = columns.map((col, cIdx) => {
            const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
            const rawVal = Array.isArray(rowObj) ? rowObj[cIdx] : rowObj?.[col.key];
            if (rawVal === undefined || rawVal === null || rawVal === '') {
                return `<c r="${ref}" t="inlineStr" s="2"><is><t></t></is></c>`;
            }
            if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
                return `<c r="${ref}" s="2"><v>${rawVal}</v></c>`;
            }
            if (typeof rawVal === 'boolean') {
                return `<c r="${ref}" t="b" s="2"><v>${rawVal ? 1 : 0}</v></c>`;
            }
            const safeStr = col.preserveRaw ? String(rawVal) : sanitizeSpreadsheetCell(rawVal);
            return `<c r="${ref}" t="inlineStr" s="2"><is><t xml:space="preserve">${xmlEscape(safeStr)}</t></is></c>`;
        }).join('');
        rowXmlParts.push(`<row r="${rowNum}">${cells}</row>`);
    });

    // Data validations for enum dropdowns
    const lastColLetter = colIndexToLetter(Math.max(columns.length - 1, 0));
    const maxDataRow = Math.max(rows.length + 50, 200);
    const validations = [];
    columns.forEach((col, cIdx) => {
        if (Array.isArray(col.enumValues) && col.enumValues.length > 0) {
            const colLetter = colIndexToLetter(cIdx);
            const formula = `"${col.enumValues.map((v) => String(v).replace(/"/g, '')).join(',')}"`;
            if (formula.length <= 255) {
                validations.push(
                    `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="${colLetter}2:${colLetter}${maxDataRow}">` +
                    `<formula1>${xmlEscape(formula)}</formula1></dataValidation>`
                );
            }
        }
    });

    const sheetView = freezeHeader && columns.length > 0
        ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
        : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

    const autoFilter = columns.length > 0 && !sheet.hidden
        ? `<autoFilter ref="A1:${lastColLetter}${Math.max(rows.length + 1, 1)}"/>`
        : '';

    const dataValidationsXml = validations.length > 0
        ? `<dataValidations count="${validations.length}">${validations.join('')}</dataValidations>`
        : '';

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        sheetView +
        (colsXml ? `<cols>${colsXml}</cols>` : '') +
        `<sheetData>${rowXmlParts.join('')}</sheetData>` +
        autoFilter +
        dataValidationsXml +
        `</worksheet>`;
}

function inferColumnsFromRows(rows) {
    const keys = [];
    const seen = new Set();
    for (const row of rows) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        for (const k of Object.keys(row)) {
            if (!seen.has(k)) {
                seen.add(k);
                keys.push(k);
            }
        }
    }
    return keys.map((key) => ({ key, header: key, width: 24 }));
}

function buildZipArchive(entries) {
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    for (const entry of entries) {
        const nameBytes = textEncoder.encode(entry.name);
        const dataBytes = entry.bytes instanceof Uint8Array ? entry.bytes : textEncoder.encode(String(entry.bytes || ''));
        const crc = crc32(dataBytes);

        // Local file header (30 bytes + name)
        const localHeader = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(localHeader.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true); // version needed
        lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
        lv.setUint16(8, 0, true); // compression method 0 (STORE)
        lv.setUint16(10, 0, true);
        lv.setUint16(12, 0x5421, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, dataBytes.length, true);
        lv.setUint32(22, dataBytes.length, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        localHeader.set(nameBytes, 30);

        localChunks.push(localHeader, dataBytes);

        // Central directory header (46 bytes + name)
        const central = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, 0, true);
        cv.setUint16(14, 0x5421, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, dataBytes.length, true);
        cv.setUint32(24, dataBytes.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        central.set(nameBytes, 46);

        centralChunks.push(central);
        offset += localHeader.length + dataBytes.length;
    }

    const centralOffset = offset;
    const centralSize = centralChunks.reduce((sum, c) => sum + c.length, 0);

    // End of central directory record (22 bytes)
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, centralOffset, true);
    ev.setUint16(20, 0, true);

    const totalBytes = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalBytes);
    let cursor = 0;
    for (const chunk of localChunks) {
        out.set(chunk, cursor);
        cursor += chunk.length;
    }
    for (const chunk of centralChunks) {
        out.set(chunk, cursor);
        cursor += chunk.length;
    }
    out.set(eocd, cursor);
    return out;
}

/**
 * Build a multi-sheet ECMA-376 `.xlsx` binary workbook (`Uint8Array`) with frozen headers,
 * styling, enum dropdown validations, and optional hidden metadata sheet.
 */
export function buildXlsxWorkbook(sheets = []) {
    const usedNames = new Set();
    const normalizedSheets = (Array.isArray(sheets) && sheets.length > 0 ? sheets : [{ name: 'Sheet1', columns: [], rows: [] }])
        .map((s) => ({
            ...s,
            safeName: sanitizeSheetName(s.name, usedNames)
        }));

    const contentTypesOverrides = normalizedSheets
        .map((_, idx) => `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join('');

    const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        contentTypesOverrides +
        `</Types>`;

    const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`;

    const workbookSheetsXml = normalizedSheets.map((s, idx) =>
        `<sheet name="${xmlEscape(s.safeName)}" sheetId="${idx + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${idx + 1}"/>`
    ).join('');

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>${workbookSheetsXml}</sheets>` +
        `</workbook>`;

    const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        normalizedSheets.map((_, idx) =>
            `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
        ).join('') +
        `<Relationship Id="rId${normalizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`;

    // Style index: 0 = default, 1 = navy bold header, 2 = wrap-text top-aligned data cell
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>` +
        `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill></fills>` +
        `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFDCE3ED"/></left><right style="thin"><color rgb="FFDCE3ED"/></right><top style="thin"><color rgb="FFDCE3ED"/></top><bottom style="thin"><color rgb="FFDCE3ED"/></bottom><diagonal/></border></borders>` +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
        `<cellXfs count="3">` +
        `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
        `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>` +
        `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` +
        `</cellXfs>` +
        `</styleSheet>`;

    const entries = [
        { name: '[Content_Types].xml', bytes: contentTypesXml },
        { name: '_rels/.rels', bytes: rootRelsXml },
        { name: 'xl/workbook.xml', bytes: workbookXml },
        { name: 'xl/_rels/workbook.xml.rels', bytes: workbookRelsXml },
        { name: 'xl/styles.xml', bytes: stylesXml },
        ...normalizedSheets.map((s, idx) => ({
            name: `xl/worksheets/sheet${idx + 1}.xml`,
            bytes: buildWorksheetXml(s)
        }))
    ];

    return buildZipArchive(entries);
}

function readZipCentralEntries(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.byteLength > XLSX_LIMITS.MAX_ARCHIVE_BYTES) {
        const err = new Error('XLSX workbook exceeds maximum archive size limit (20 MB)');
        err.statusCode = 400;
        throw err;
    }
    if (bytes.byteLength < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        const err = new Error('Invalid XLSX archive: missing ZIP PK header');
        err.statusCode = 400;
        throw err;
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Find EOCD scanning backwards from end (allow up to 64KB comment)
    let eocdOffset = -1;
    const minScan = Math.max(0, bytes.byteLength - 65557);
    for (let i = bytes.byteLength - 22; i >= minScan; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset === -1) {
        const err = new Error('Malformed XLSX archive: missing central directory trailer');
        err.statusCode = 400;
        throw err;
    }

    const entryCount = view.getUint16(eocdOffset + 10, true);
    const centralOffset = view.getUint32(eocdOffset + 16, true);
    if (entryCount > XLSX_LIMITS.MAX_ENTRIES) {
        const err = new Error(`XLSX archive contains too many entries (${entryCount} > ${XLSX_LIMITS.MAX_ENTRIES})`);
        err.statusCode = 400;
        throw err;
    }

    const entries = [];
    let cursor = centralOffset;
    let totalUncompressed = 0;

    for (let i = 0; i < entryCount; i++) {
        if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
            const err = new Error('Corrupt XLSX central directory entry');
            err.statusCode = 400;
            throw err;
        }
        const method = view.getUint16(cursor + 10, true);
        const compressedSize = view.getUint32(cursor + 20, true);
        const uncompressedSize = view.getUint32(cursor + 24, true);
        const nameLen = view.getUint16(cursor + 28, true);
        const extraLen = view.getUint16(cursor + 30, true);
        const commentLen = view.getUint16(cursor + 32, true);
        const localOffset = view.getUint32(cursor + 42, true);
        const name = textDecoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));

        if (uncompressedSize > XLSX_LIMITS.MAX_ENTRY_UNCOMPRESSED_BYTES) {
            const err = new Error(`XLSX entry "${name}" exceeds uncompressed limit (10 MB)`);
            err.statusCode = 400;
            throw err;
        }
        totalUncompressed += uncompressedSize;
        if (totalUncompressed > XLSX_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES) {
            const err = new Error('XLSX archive uncompressed size exceeds limit (40 MB)');
            err.statusCode = 400;
            throw err;
        }
        if (compressedSize > 0 && uncompressedSize / compressedSize > XLSX_LIMITS.MAX_COMPRESSION_RATIO) {
            const err = new Error(`XLSX compression ratio exceeded (${name})`);
            err.statusCode = 400;
            throw err;
        }

        if (localOffset < 0 || localOffset + 30 > bytes.length) {
            const err = new Error(`XLSX entry "${name}" has invalid local header offset`);
            err.statusCode = 400;
            throw err;
        }
        const localNameLen = view.getUint16(localOffset + 26, true);
        const localExtraLen = view.getUint16(localOffset + 28, true);
        const dataStart = localOffset + 30 + localNameLen + localExtraLen;
        if (dataStart > bytes.length || dataStart + compressedSize > bytes.length) {
            const err = new Error(`XLSX entry "${name}" payload exceeds archive bounds`);
            err.statusCode = 400;
            throw err;
        }
        const payload = bytes.subarray(dataStart, dataStart + compressedSize);

        entries.push({ name, method, uncompressedSize, payload });
        cursor += 46 + nameLen + extraLen + commentLen;
    }

    return entries;
}

async function decodeEntryBytes(entry, inflateRaw = null) {
    if (entry.method === 0) return entry.payload;
    if (entry.method === 8) {
        if (typeof inflateRaw === 'function') {
            return await inflateRaw(entry.payload, entry.uncompressedSize);
        }
        if (typeof globalThis.DecompressionStream === 'function') {
            const ds = new globalThis.DecompressionStream('deflate-raw');
            const writer = ds.writable.getWriter();
            writer.write(entry.payload);
            writer.close();
            const chunks = [];
            const reader = ds.readable.getReader();
            let total = 0;
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                total += value.byteLength;
                if (total > XLSX_LIMITS.MAX_ENTRY_UNCOMPRESSED_BYTES) {
                    throw Object.assign(new Error('XLSX decompressed entry exceeds 10 MB safety limit'), { statusCode: 400 });
                }
                chunks.push(value);
            }
            const out = new Uint8Array(total);
            let offset = 0;
            for (const c of chunks) {
                out.set(c, offset);
                offset += c.length;
            }
            return out;
        }
        throw Object.assign(new Error('Deflate decompression unavailable in this runtime'), { statusCode: 500 });
    }
    throw Object.assign(new Error(`Unsupported XLSX ZIP compression method ${entry.method}`), { statusCode: 400 });
}

function parseSharedStrings(xmlText) {
    if (!xmlText) return [];
    const items = [];
    const siRegex = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/gi;
    let m;
    while ((m = siRegex.exec(xmlText)) !== null) {
        const inner = m[1];
        const parts = [];
        const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi;
        let tm;
        while ((tm = tRegex.exec(inner)) !== null) {
            parts.push(xmlUnescape(tm[1]));
        }
        items.push(parts.join(''));
    }
    return items;
}

function parseWorksheetRows(xmlText, sharedStrings = []) {
    const rows = [];
    const rowRegex = /<row\b([^>]*)>([\s\S]*?)<\/row>/gi;
    let rm;
    while ((rm = rowRegex.exec(xmlText)) !== null) {
        const rowBody = rm[2];
        const rowCells = [];
        const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
        let cm;
        let fallbackColIdx = 0;
        while ((cm = cellRegex.exec(rowBody)) !== null) {
            const attrs = cm[1] || '';
            const inner = cm[2] || '';
            const refMatch = /\br="([^"]+)"/i.exec(attrs);
            const typeMatch = /\bt="([^"]+)"/i.exec(attrs);
            const cellType = typeMatch ? typeMatch[1] : 'n';

            const explicitCol = refMatch ? cellRefToColIndex(refMatch[1]) : -1;
            const colIdx = explicitCol >= 0 ? explicitCol : fallbackColIdx;
            fallbackColIdx = colIdx + 1;

            let value;
            if (cellType === 'inlineStr') {
                const tMatches = [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)];
                value = tMatches.map((m) => xmlUnescape(m[1])).join('');
            } else {
                const vMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i.exec(inner);
                const rawV = vMatch ? xmlUnescape(vMatch[1]) : '';
                if (cellType === 's') {
                    const ssIdx = Number.parseInt(rawV, 10);
                    value = Number.isInteger(ssIdx) && sharedStrings[ssIdx] !== undefined ? sharedStrings[ssIdx] : '';
                } else if (cellType === 'b') {
                    value = rawV === '1' ? 'TRUE' : 'FALSE';
                } else {
                    value = rawV;
                }
            }

            while (rowCells.length <= colIdx) rowCells.push('');
            rowCells[colIdx] = normalizeImportedCell(value);
        }
        rows.push(rowCells);
    }

    if (rows.length === 0) return { headers: [], records: [], rawRows: [] };

    const headers = rows[0].map((h, idx) => String(h || '').trim() || `Column ${idx + 1}`);
    const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
    const records = [];
    for (let r = 1; r < rows.length; r++) {
        const vals = rows[r];
        if (!vals.some((cell) => String(cell ?? '').trim() !== '')) continue;
        const obj = {};
        headers.forEach((header, idx) => {
            if (forbidden.has(header)) return;
            obj[header] = vals[idx] ?? '';
        });
        records.push(obj);
    }

    return { headers, records, rawRows: rows };
}

/**
 * Parse an `.xlsx` workbook buffer into `{ sheets: [{ name, hidden, headers, records, rawRows }] }`.
 * Rejects zip bombs, >20MB archives, and >256 entries before inflation.
 */
export async function parseXlsxWorkbook(buffer, { inflateRaw = null } = {}) {
    const entries = readZipCentralEntries(buffer);
    const byPath = new Map();
    let totalActualBytes = 0;
    for (const entry of entries) {
        const cleanName = entry.name.replace(/^\/+/, '');
        const decoded = await decodeEntryBytes(entry, inflateRaw);
        totalActualBytes += decoded.byteLength;
        if (totalActualBytes > XLSX_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES) {
            const err = new Error('XLSX archive uncompressed size exceeds limit (40 MB)');
            err.statusCode = 400;
            throw err;
        }
        byPath.set(cleanName, decoded);
    }

    const getText = (p) => {
        const b = byPath.get(p);
        return b ? textDecoder.decode(b) : '';
    };

    const sharedStrings = parseSharedStrings(getText('xl/sharedStrings.xml'));
    const workbookXml = getText('xl/workbook.xml');
    const relsXml = getText('xl/_rels/workbook.xml.rels');

    const relTargets = new Map();
    const relRegex = /<Relationship\b([^>]*?)\/?>/gi;
    let relM;
    while ((relM = relRegex.exec(relsXml)) !== null) {
        const attrs = relM[1];
        const id = /\bId="([^"]+)"/i.exec(attrs)?.[1];
        const target = /\bTarget="([^"]+)"/i.exec(attrs)?.[1];
        if (id && target) {
            const normalizedTarget = target.startsWith('/') ? target.slice(1) : (target.startsWith('xl/') ? target : `xl/${target}`);
            relTargets.set(id, normalizedTarget);
        }
    }

    const sheets = [];
    const sheetRegex = /<sheet\b([^>]*?)\/?>/gi;
    let sm;
    while ((sm = sheetRegex.exec(workbookXml)) !== null) {
        const attrs = sm[1];
        const name = xmlUnescape(/\bname="([^"]+)"/i.exec(attrs)?.[1] || 'Sheet');
        const state = /\bstate="([^"]+)"/i.exec(attrs)?.[1] || 'visible';
        const rId = /\br:id="([^"]+)"/i.exec(attrs)?.[1];
        const targetPath = relTargets.get(rId) || `xl/worksheets/sheet${sheets.length + 1}.xml`;
        const sheetXml = getText(targetPath);
        if (!sheetXml) continue;
        const parsed = parseWorksheetRows(sheetXml, sharedStrings);
        sheets.push({
            name,
            hidden: state === 'hidden' || state === 'veryHidden',
            ...parsed
        });
    }

    // Fallback: if workbook.xml omitted r:id targets, scan sheet*.xml directly
    if (sheets.length === 0) {
        for (const [entryPath, bytes] of byPath.entries()) {
            if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(entryPath)) {
                const parsed = parseWorksheetRows(textDecoder.decode(bytes), sharedStrings);
                sheets.push({
                    name: entryPath.split('/').pop().replace(/\.xml$/i, ''),
                    hidden: false,
                    ...parsed
                });
            }
        }
    }

    return { sheets };
}
