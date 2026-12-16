import fs from 'node:fs/promises';
import path from 'node:path';
import { api, describeError } from '../api/api-client.js';
import { configManager } from '../config/config-manager.js';
import { getFallbackFormatSpec } from '../lib/formats.js';
import { readSpec, specToDocFallback } from '../lib/spec.js';
import { buildReqIfPayload, buildRequirementSheet, buildSpecSheets } from '../lib/contracts/sheet.js';
import { serializeDelimitedTable } from '../lib/contracts/spreadsheet.js';
import { buildXlsxWorkbook } from '../lib/contracts/xlsx.js';
import { serializeReqIf } from '../lib/contracts/reqif.js';
import { logger } from '../utils/logger.js';

const SUPPORTED_EXPORT_FORMATS = new Set(['xlsx', 'csv', 'tsv', 'reqif']);

function slugifyTitle(raw) {
    return String(raw || 'sra-specification')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64) || 'sra-specification';
}

export async function exportSpec(options = {}) {
    logger.setJsonMode(options.json);
    const fmt = String(options.format || 'xlsx').toLowerCase();
    if (!SUPPORTED_EXPORT_FORMATS.has(fmt)) {
        logger.error(`Unsupported export format '${fmt}'. Use one of: xlsx, csv, tsv, reqif`);
        process.exitCode = 1;
        return;
    }

    let doc;
    let spec;
    let analysisId = options.analysis || null;

    if (options.offline) {
        const local = await readSpec();
        analysisId = analysisId || local?.analysisId || 'local';
        spec = local?.formatSpecSnapshot || getFallbackFormatSpec(local?.formatId || 'ieee830') || { id: 'ieee830', name: 'IEEE 830', sections: [] };
        doc = specToDocFallback(local, spec);
    } else {
        const config = await configManager.load();
        analysisId = analysisId || config.analysisId;
        if (!analysisId) {
            logger.error("No analysis linked. Pass -a <analysisId>, --offline, or run 'sra init'.");
            process.exitCode = 1;
            return;
        }
        try {
            const response = await api.get(`/api/analyze/${analysisId}?mode=sync`);
            const analysis = response?.data ?? response;
            doc = analysis?.resultJson || analysis || {};
            spec = doc.formatSpecSnapshot || getFallbackFormatSpec(doc.formatId || 'ieee830') || { id: doc.formatId || 'ieee830', name: doc.formatName || 'Specification', sections: [] };
        } catch (error) {
            logger.error('Failed to fetch analysis for export', describeError(error));
            process.exitCode = 1;
            return;
        }
    }

    const outPath = path.resolve(
        options.out || `${slugifyTitle(doc.projectTitle || analysisId)}.${fmt}`
    );

    const exists = await fs.access(outPath).then(() => true, () => false);
    if (exists && !options.force) {
        logger.error(`Refusing to overwrite existing file "${outPath}". Pass --force to overwrite.`);
        process.exitCode = 1;
        return;
    }

    let exportedCount;

    if (fmt === 'xlsx') {
        const specSheets = buildSpecSheets(doc, spec);
        const reqSheet = specSheets.find((s) => s.name === 'Requirements');
        const reqCount = reqSheet?.rows?.length ?? 0;
        exportedCount = specSheets.reduce((sum, s) => sum + (s.rows?.length || 0), 0);

        const sheets = [
            {
                name: 'Document Control',
                columns: [{ key: 'field', header: 'Field' }, { key: 'value', header: 'Value' }],
                rows: [
                    { field: 'Analysis ID', value: analysisId },
                    { field: 'Title', value: doc.projectTitle || 'Untitled' },
                    { field: 'Format', value: spec.name || spec.id },
                    { field: 'Requirement Count', value: String(reqCount) }
                ]
            },
            ...specSheets,
            {
                name: '_sra_meta',
                hidden: true,
                freezeHeader: false,
                columns: [
                    { key: 'key', header: 'key', width: 24, preserveRaw: true },
                    { key: 'value', header: 'value', width: 80, preserveRaw: true }
                ],
                rows: [
                    { key: 'schema', value: 'sra-excel-v2' },
                    { key: 'analysisId', value: String(analysisId) },
                    { key: 'formatId', value: String(spec.id || 'ieee830') },
                    { key: 'projectTitle', value: String(doc.projectTitle || 'Untitled') },
                    { key: 'exportedAt', value: new Date().toISOString() },
                    { key: 'specSnapshotJson', value: JSON.stringify(spec) }
                ]
            }
        ];

        const bytes = buildXlsxWorkbook(sheets);
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, bytes);
    } else if (fmt === 'reqif') {
        const payload = buildReqIfPayload(doc, spec);
        exportedCount = payload.requirements.length;
        const xml = serializeReqIf({
            identifier: analysisId,
            projectTitle: doc.projectTitle || 'Untitled Specification',
            formatName: spec.name || spec.id,
            ...payload
        });
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, xml, 'utf8');
    } else {
        const { columns, rows } = buildRequirementSheet(doc, spec);
        exportedCount = rows.length;
        const headers = columns.map((c) => c.header || c.key);
        const matrixRows = rows.map((r) => columns.map((c) => r[c.key] ?? ''));
        const csvText = serializeDelimitedTable(headers, matrixRows, {
            delimiter: fmt === 'tsv' ? '\t' : ','
        });
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, csvText, 'utf8');
    }

    if (options.json) {
        logger.json({ analysisId, format: fmt, outPath, requirements: exportedCount });
    } else {
        logger.success(`Exported ${exportedCount} requirement(s) to ${outPath} (${fmt.toUpperCase()})`);
    }
    return { analysisId, format: fmt, outPath, requirements: exportedCount };
}
