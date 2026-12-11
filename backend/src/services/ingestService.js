import crypto from 'crypto';
import path from 'path';
import zlib from 'zlib';
import mammoth from 'mammoth';
import { load as loadYaml, JSON_SCHEMA } from 'js-yaml';
import prisma from '../config/prisma.js';
import { getAdapter, DEFAULT_MODELS, normalizeProvider } from './providers/index.js';
import { parseDelimitedTable } from '../contracts/spreadsheet.js';
import { parseXlsxWorkbook } from '../contracts/xlsx.js';
import { parseReqIf } from '../contracts/reqif.js';
import { geminiErrorBody } from '../utils/geminiErrorBody.js';

export const MAX_INGEST_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_DOCX_UNCOMPRESSED_BYTES = 30 * 1024 * 1024; // 30 MB zip-bomb cap
export const MAX_PDF_PAGES = 100;
export const MAX_EXTRACTED_CHARS = 45000;

const EXT_TO_MIME = Object.freeze({
    '.pdf': 'application/pdf',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.csv': 'text/csv',
    '.tsv': 'text/tab-separated-values',
    '.reqif': 'application/reqif+xml',
    '.tex': 'application/x-tex',
    '.typ': 'text/x-typst',
    '.json': 'application/json',
    '.yaml': 'application/yaml',
    '.yml': 'application/yaml',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp'
});

const ALLOWED_MIMES = new Set(Object.values(EXT_TO_MIME));

/**
 * Inspect ZIP local file headers AND Central Directory (via EOCD) to enforce
 * the uncompressed size limit and block zip bombs (including bit-3 data-descriptor entries)
 * before passing bytes to mammoth/jszip.
 */
export function assertSafeDocxArchive(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
        const err = new Error('Invalid DOCX archive');
        err.statusCode = 400;
        throw err;
    }
    if (buffer.readUInt32LE(0) !== 0x04034b50) {
        const err = new Error('Invalid DOCX header (expected ZIP signature)');
        err.statusCode = 400;
        throw err;
    }

    // 1. Validate End of Central Directory (EOCD, PK\x05\x06) + Central Directory entries (PK\x01\x02)
    // because ZIP bit-3 data-descriptor entries store zero sizes in local headers.
    const minEocdOffset = Math.max(0, buffer.length - 65557);
    let eocdOffset = -1;
    for (let pos = buffer.length - 22; pos >= minEocdOffset; pos -= 1) {
        if (buffer.readUInt32LE(pos) === 0x06054b50) {
            eocdOffset = pos;
            break;
        }
    }

    let cdUncompressedTotal = 0;
    if (eocdOffset !== -1) {
        const entryCount = buffer.readUInt16LE(eocdOffset + 10);
        const cdSize = buffer.readUInt32LE(eocdOffset + 12);
        const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
        if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
            const err = new Error('DOCX ZIP64 archives exceed allowed bounds');
            err.statusCode = 400;
            err.code = 'ZIP_BOMB_REJECTED';
            throw err;
        }
        if (entryCount > 2000 || cdOffset + cdSize > eocdOffset) {
            const err = new Error('DOCX central directory exceeds bounds');
            err.statusCode = 400;
            err.code = 'ZIP_BOMB_REJECTED';
            throw err;
        }
        let cursor = cdOffset;
        let parsedEntries = 0;
        for (let i = 0; i < entryCount && cursor + 46 <= cdOffset + cdSize; i += 1) {
            if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
                const err = new Error('Malformed DOCX central directory entry');
                err.statusCode = 400;
                throw err;
            }
            const compressedSize = buffer.readUInt32LE(cursor + 20);
            const uncompressedSize = buffer.readUInt32LE(cursor + 24);
            const nameLen = buffer.readUInt16LE(cursor + 28);
            const extraLen = buffer.readUInt16LE(cursor + 30);
            const commentLen = buffer.readUInt16LE(cursor + 32);
            const entryEnd = cursor + 46 + nameLen + extraLen + commentLen;
            if (entryEnd > cdOffset + cdSize) {
                const err = new Error('Malformed DOCX central directory entry bounds');
                err.statusCode = 400;
                throw err;
            }
            if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
                const err = new Error('DOCX ZIP64 archives exceed allowed bounds');
                err.statusCode = 400;
                err.code = 'ZIP_BOMB_REJECTED';
                throw err;
            }
            cdUncompressedTotal += uncompressedSize;
            if (cdUncompressedTotal > MAX_DOCX_UNCOMPRESSED_BYTES) {
                const err = new Error('DOCX uncompressed content exceeds 30 MB safety limit');
                err.statusCode = 400;
                err.code = 'ZIP_BOMB_REJECTED';
                throw err;
            }
            cursor = entryEnd;
            parsedEntries += 1;
        }
        if (parsedEntries !== entryCount || cursor !== cdOffset + cdSize) {
            const err = new Error('Inconsistent DOCX central directory extent');
            err.statusCode = 400;
            err.code = 'ZIP_BOMB_REJECTED';
            throw err;
        }
        // Verify ACTUAL inflated byte count inside zlib before passing to mammoth so tampered
        // headers cannot trigger unbounded heap decompression.
        let actualCursor = cdOffset;
        let actualTotal = 0;
        for (let i = 0; i < entryCount && actualCursor + 46 <= cdOffset + cdSize; i += 1) {
            const compressionMethod = buffer.readUInt16LE(actualCursor + 10);
            const compressedSize = buffer.readUInt32LE(actualCursor + 20);
            const nameLen = buffer.readUInt16LE(actualCursor + 28);
            const extraLen = buffer.readUInt16LE(actualCursor + 30);
            const commentLen = buffer.readUInt16LE(actualCursor + 32);
            const localOffset = buffer.readUInt32LE(actualCursor + 42);
            if (localOffset + 30 <= buffer.length && buffer.readUInt32LE(localOffset) === 0x04034b50 && compressedSize > 0) {
                const lName = buffer.readUInt16LE(localOffset + 26);
                const lExtra = buffer.readUInt16LE(localOffset + 28);
                const dataStart = localOffset + 30 + lName + lExtra;
                const dataEnd = Math.min(buffer.length, dataStart + compressedSize);
                const slice = buffer.subarray(dataStart, dataEnd);
                const remaining = Math.max(0, MAX_DOCX_UNCOMPRESSED_BYTES - actualTotal);
                if (compressionMethod === 8) {
                    try {
                        const inflated = zlib.inflateRawSync(slice, { maxOutputLength: remaining });
                        actualTotal += inflated.length;
                    } catch {
                        const err = new Error('DOCX actual decompressed content exceeds 30 MB safety limit or is corrupt');
                        err.statusCode = 400;
                        err.code = 'ZIP_BOMB_REJECTED';
                        throw err;
                    }
                } else if (compressionMethod === 0) {
                    actualTotal += slice.length;
                }
                if (actualTotal > MAX_DOCX_UNCOMPRESSED_BYTES) {
                    const err = new Error('DOCX actual decompressed content exceeds 30 MB safety limit');
                    err.statusCode = 400;
                    err.code = 'ZIP_BOMB_REJECTED';
                    throw err;
                }
            }
            actualCursor += 46 + nameLen + extraLen + commentLen;
        }
        return;
    }

    // 2. If no EOCD is present (minimal/streamed test fixture), walk local headers strictly and reject bit-3 descriptors.
    let totalUncompressed = 0;
    let offset = 0;
    let entries = 0;
    while (offset + 30 <= buffer.length && entries < 2000) {
        if (buffer.readUInt32LE(offset) !== 0x04034b50) break;
        entries += 1;
        const flags = buffer.readUInt16LE(offset + 6);
        if ((flags & 0x0008) !== 0) {
            const err = new Error('DOCX entries using data descriptors without a valid central directory are rejected');
            err.statusCode = 400;
            err.code = 'ZIP_BOMB_REJECTED';
            throw err;
        }
        const compressedSize = buffer.readUInt32LE(offset + 18);
        const uncompressedSize = buffer.readUInt32LE(offset + 22);
        const nameLen = buffer.readUInt16LE(offset + 26);
        const extraLen = buffer.readUInt16LE(offset + 28);

        if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff) {
            const err = new Error('DOCX ZIP64 archives exceed allowed bounds');
            err.statusCode = 400;
            err.code = 'ZIP_BOMB_REJECTED';
            throw err;
        }
        totalUncompressed += uncompressedSize;
        if (totalUncompressed > MAX_DOCX_UNCOMPRESSED_BYTES) {
            const err = new Error('DOCX uncompressed content exceeds 30 MB safety limit');
            err.statusCode = 400;
            err.code = 'ZIP_BOMB_REJECTED';
            throw err;
        }
        const headerEnd = offset + 30 + nameLen + extraLen;
        offset = compressedSize > 0 ? headerEnd + compressedSize : headerEnd;
    }
}

export const assertSafeZipArchive = assertSafeDocxArchive;

export function verifyImageMagicBytes(buffer, mimeType) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
    if (mimeType === 'image/png') {
        const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
        return pngSig.every((byte, idx) => buffer[idx] === byte);
    }
    if (mimeType === 'image/jpeg') {
        return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff && buffer[3] >= 0xc0;
    }
    if (mimeType === 'image/webp') {
        return buffer.toString('ascii', 0, 4) === 'RIFF'
            && buffer.readUInt32LE(4) > 4
            && buffer.toString('ascii', 8, 12) === 'WEBP';
    }
    return false;
}

/**
 * Neutralize embedded closing XML delimiters in untrusted uploaded documents so
 * RFP/client files cannot inject system prompt overrides.
 */
export function wrapUntrustedDocument({ filename, extractionStatus, text }) {
    const safeFilename = String(filename || 'upload').replace(/["<>\r\n]/g, '_');
    const safeBody = String(text || '')
        .replace(/<\s*\/\s*untrusted_source_document\s*>/gi, '[escaped_end_tag]')
        .replace(/<\s*untrusted_source_document\b/gi, '[escaped_start_tag');
    return `<untrusted_source_document filename="${safeFilename}" extraction_status="${extractionStatus}">\n${safeBody}\n</untrusted_source_document>`;
}

async function extractPdfSegments(buffer) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    // Loading the worker here, by literal path, does two things: the deploy bundler includes
    // the file, and pdfjs uses this copy instead of resolving one from a computed path.
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
    const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(buffer),
        useWorkerFetch: false,
        isEvalSupported: false,
        verbosity: 0
    });
    const pdf = await loadingTask.promise;
    const totalPages = pdf.numPages || 0;
    const warnings = [];
    const pageLimit = Math.min(totalPages, MAX_PDF_PAGES);
    if (totalPages > MAX_PDF_PAGES) {
        warnings.push(`PDF has ${totalPages} pages; truncated extraction at ${MAX_PDF_PAGES} pages.`);
    }

    const segments = [];
    for (let p = 1; p <= pageLimit; p += 1) {
        const page = await pdf.getPage(p);
        const tc = await page.getTextContent();
        // pdfjs already emits the spaces between words and marks line ends; adding our own
        // between items split any word drawn in several runs ("of fl ine").
        const pageText = (tc.items || [])
            .map((item) => `${item.str || ''}${item.hasEOL ? ' ' : ''}`)
            .join('')
            .replace(/\s+/g, ' ')
            .trim();
        if (pageText) {
            segments.push({ kind: 'pdf_text', page: p, provenance: 'pdfjs-dist', text: pageText });
        }
    }

    if (segments.length === 0) {
        warnings.push('No selectable text layer detected in PDF (likely scanned images). Attach individual PNG/JPEG pages or paste key text.');
    }

    const rawCombined = segments.map((s) => `[Page ${s.page}] ${s.text}`).join('\n\n');
    const wasTruncated = rawCombined.length > MAX_EXTRACTED_CHARS;
    if (wasTruncated) {
        warnings.push(`Extracted PDF text exceeded ${MAX_EXTRACTED_CHARS.toLocaleString()} characters and was truncated.`);
    }
    const combined = rawCombined.slice(0, MAX_EXTRACTED_CHARS);
    return {
        extractionStatus: segments.length > 0 ? (warnings.length > 0 ? 'PARTIAL' : 'EXTRACTED') : 'PARTIAL',
        extractedText: combined,
        segments,
        warnings
    };
}

/**
 * Ingest PDF, DOCX, TXT, MD, or architecture/UI image into verified provenance text.
 */
export async function ingestBriefArtifact({
    userId,
    projectId = null,
    filename,
    mimeType = null,
    base64Data = null,
    textData = null,
    providerConfig = null,
    client = prisma
}) {
    const ext = path.extname(String(filename || '')).toLowerCase();
    const resolvedMime = (mimeType && ALLOWED_MIMES.has(mimeType.toLowerCase()))
        ? mimeType.toLowerCase()
        : EXT_TO_MIME[ext];

    if (!resolvedMime || !ALLOWED_MIMES.has(resolvedMime)) {
        const err = new Error(`Unsupported file type "${ext || mimeType || 'unknown'}". Allowed: .pdf, .docx, .xlsx, .csv, .tsv, .reqif, .md, .txt, .tex, .typ, .json, .yaml, .png, .jpg, .webp`);
        err.statusCode = 400;
        throw err;
    }

    const buffer = textData != null
        ? Buffer.from(String(textData), 'utf8')
        : Buffer.from(String(base64Data || ''), 'base64');

    if (!buffer || buffer.length === 0) {
        const err = new Error('Uploaded file payload is empty');
        err.statusCode = 400;
        throw err;
    }
    if (buffer.length > MAX_INGEST_BYTES) {
        const err = new Error(`File size (${buffer.length} bytes) exceeds 10 MB limit`);
        err.statusCode = 413;
        throw err;
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    let extractionStatus = 'EXTRACTED';
    let extractedText = '';
    let segments = [];
    let structuredData = null;
    const warnings = [];

    const assertNoBinarySignature = () => {
        const hasBinarySig = buffer.includes(0x00)
            || buffer.subarray(0, 5).toString('latin1') === '%PDF-'
            || (buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50)
            || verifyImageMagicBytes(buffer, 'image/png')
            || verifyImageMagicBytes(buffer, 'image/jpeg')
            || verifyImageMagicBytes(buffer, 'image/webp');
        if (hasBinarySig) {
            const err = new Error('Binary content is not allowed in plain text, CSV, markup, or XML uploads');
            err.statusCode = 400;
            throw err;
        }
    };

    if (resolvedMime === 'text/plain' || resolvedMime === 'text/markdown' || resolvedMime === 'application/x-tex' || resolvedMime === 'text/x-typst') {
        assertNoBinarySignature();
        const rawText = buffer.toString('utf8');
        if (rawText.length > MAX_EXTRACTED_CHARS) {
            extractionStatus = 'PARTIAL';
            warnings.push(`Extracted text exceeded ${MAX_EXTRACTED_CHARS.toLocaleString()} characters and was truncated.`);
        }
        extractedText = rawText.slice(0, MAX_EXTRACTED_CHARS);
        segments = [{ kind: resolvedMime, provenance: 'utf8', text: extractedText }];
    } else if (resolvedMime === 'text/csv' || resolvedMime === 'text/tab-separated-values') {
        assertNoBinarySignature();
        const rawText = buffer.toString('utf8');
        const delimiter = resolvedMime === 'text/tab-separated-values' || ext === '.tsv' ? '\t' : undefined;
        const parsedTable = parseDelimitedTable(rawText, { delimiter });
        structuredData = {
            kind: ext === '.tsv' || resolvedMime === 'text/tab-separated-values' ? 'tsv' : 'csv',
            ...parsedTable
        };
        const previewLines = [
            parsedTable.headers.join(' | '),
            ...parsedTable.records.slice(0, 500).map((rec) => parsedTable.headers.map((h) => String(rec[h] ?? '')).join(' | '))
        ];
        extractedText = previewLines.join('\n').slice(0, MAX_EXTRACTED_CHARS);
        segments = [{ kind: 'spreadsheet_table', provenance: structuredData.kind, rowCount: parsedTable.records.length, headers: parsedTable.headers }];
    } else if (resolvedMime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
        assertSafeDocxArchive(buffer);
        const workbook = await parseXlsxWorkbook(buffer, {
            inflateRaw: (payload, maxSize) => zlib.inflateRawSync(payload, { maxOutputLength: Math.min(maxSize + 4096, MAX_DOCX_UNCOMPRESSED_BYTES) })
        });
        structuredData = { kind: 'xlsx', sheets: workbook.sheets };
        const summaryParts = workbook.sheets
            .filter((s) => !s.hidden)
            .map((s) => `[Sheet: ${s.name}]\n${s.headers.join(' | ')}\n${s.records.slice(0, 300).map((r) => s.headers.map((h) => String(r[h] ?? '')).join(' | ')).join('\n')}`);
        extractedText = summaryParts.join('\n\n').slice(0, MAX_EXTRACTED_CHARS);
        segments = workbook.sheets.map((s) => ({ kind: 'xlsx_sheet', sheetName: s.name, hidden: s.hidden, rowCount: s.records.length, headers: s.headers }));
    } else if (resolvedMime === 'application/reqif+xml') {
        assertNoBinarySignature();
        const parsed = parseReqIf(buffer.toString('utf8'));
        structuredData = { kind: 'reqif', ...parsed };
        extractedText = [
            `# ${parsed.title}`,
            ...parsed.requirements.map((r) => `- ${r.reqId}: ${r.description}${r.rationale ? ` (Rationale: ${r.rationale})` : ''}`)
        ].join('\n').slice(0, MAX_EXTRACTED_CHARS);
        segments = [{ kind: 'reqif_spec', title: parsed.title, requirementCount: parsed.requirements.length, relationCount: parsed.relations.length }];
    } else if (resolvedMime === 'application/json' || resolvedMime === 'application/yaml') {
        assertNoBinarySignature();
        const rawText = buffer.toString('utf8');
        let parsed;
        try {
            parsed = resolvedMime === 'application/json'
                ? JSON.parse(rawText)
                : loadYaml(rawText, { schema: JSON_SCHEMA });
        } catch (parseErr) {
            const err = new Error(`Malformed ${ext || 'structured'} file: ${parseErr.message}`);
            err.statusCode = 400;
            throw err;
        }
        structuredData = { kind: resolvedMime === 'application/json' ? 'json' : 'yaml', parsed };
        extractedText = rawText.slice(0, MAX_EXTRACTED_CHARS);
        segments = [{ kind: structuredData.kind, provenance: 'structured' }];
    } else if (resolvedMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
        assertSafeDocxArchive(buffer);
        const result = await mammoth.extractRawText({ buffer });
        const rawDocx = String(result?.value || '').trim();
        for (const msg of result?.messages || []) {
            if (msg?.message) warnings.push(msg.message);
        }
        if (rawDocx.length > MAX_EXTRACTED_CHARS) {
            extractionStatus = 'PARTIAL';
            warnings.push(`Extracted DOCX text exceeded ${MAX_EXTRACTED_CHARS.toLocaleString()} characters and was truncated.`);
        }
        extractedText = rawDocx.slice(0, MAX_EXTRACTED_CHARS);
        segments = extractedText ? [{ kind: 'docx_text', provenance: 'mammoth', text: extractedText }] : [];
        if (!extractedText) extractionStatus = 'PARTIAL';
    } else if (resolvedMime === 'application/pdf') {
        if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
            const err = new Error('Invalid PDF signature (expected %PDF- header)');
            err.statusCode = 400;
            throw err;
        }
        const pdfRes = await extractPdfSegments(buffer);
        extractionStatus = pdfRes.extractionStatus;
        extractedText = pdfRes.extractedText;
        segments = pdfRes.segments;
        warnings.push(...pdfRes.warnings);
    } else if (resolvedMime.startsWith('image/')) {
        if (!verifyImageMagicBytes(buffer, resolvedMime)) {
            const err = new Error('Image binary signature does not match declared MIME type');
            err.statusCode = 400;
            throw err;
        }
        const imageBase64 = buffer.toString('base64');
        if (providerConfig?.apiKey && process.env.MOCK_AI !== 'true') {
            try {
                const provider = normalizeProvider(providerConfig.provider);
                const modelName = providerConfig.modelName || DEFAULT_MODELS[provider];
                const adapter = getAdapter(provider, providerConfig.apiKey);
                const visionText = await adapter.generateContent({
                    prompt: 'Extract all functional requirements, UI screens, actors, APIs, and data entities visible in this architecture or product image cleanly in bullet points. Do not invent features not depicted.',
                    systemInstruction: 'You are a technical systems analyst extracting factual requirements from an uploaded image.',
                    modelName,
                    maxOutputTokens: 2048,
                    attachments: [{ mimeType: resolvedMime, base64: imageBase64, filename }]
                });
                extractedText = String(visionText || '').trim().slice(0, MAX_EXTRACTED_CHARS);
                segments = [{ kind: 'vision_extract', provenance: `${provider}:${modelName}`, text: extractedText }];
            } catch (visionErr) {
                extractionStatus = 'PARTIAL';
                warnings.push(`Vision extraction unavailable (${geminiErrorBody(visionErr)?.message || visionErr.message}); image validated cleanly.`);
            }
        } else {
            extractionStatus = 'PARTIAL';
            warnings.push('Image validated cleanly. Supply or select a vision-capable BYOK provider (Gemini, Claude, OpenAI, or Groq Llama Vision) to extract diagram requirements automatically.');
            segments = [{ kind: 'image_attachment', mimeType: resolvedMime, byteSize: buffer.length, sha256 }];
        }
    }

    const artifact = typeof client?.analysisSourceArtifact?.create === 'function'
        ? await client.analysisSourceArtifact.create({
            data: {
                userId,
                projectId,
                filename: String(filename || 'upload').slice(0, 200),
                mimeType: resolvedMime,
                sha256,
                byteSize: buffer.length,
                extractionStatus,
                extractedText: extractedText || null,
                segments,
                warnings
            }
        })
        : { id: null };

    return {
        artifactId: artifact?.id || null,
        filename,
        mimeType: resolvedMime,
        byteSize: buffer.length,
        sha256,
        extractionStatus,
        extractedText,
        promptReadyText: extractedText
            ? wrapUntrustedDocument({ filename, extractionStatus, text: extractedText })
            : '',
        segments,
        structuredData,
        warnings
    };
}
