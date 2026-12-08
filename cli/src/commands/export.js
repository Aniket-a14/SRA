import fs from 'node:fs/promises';
import path from 'node:path';
import { api, describeError } from '../api/api-client.js';
import { configManager } from '../config/config-manager.js';
import { getFallbackFormatSpec } from '../lib/formats.js';
import { readSpec, specToDocFallback } from '../lib/spec.js';
import { extractCanonicalRequirements } from '../lib/contracts/requirements.js';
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

function buildColumnsForSpec(spec) {
    const base = [
        { key: 'reqId', header: 'Requirement ID' },
        { key: 'sectionTitle', header: 'Section' },
        { key: 'text', header: 'Requirement Statement' },
        { key: 'priority', header: 'Priority' },
        { key: 'verificationMethod', header: 'Verification Method' },
        { key: 'rationale', header: 'Rationale' }
    ];
    for (const attr of spec?.customAttributes || []) {
        base.push({
            key: `attr_${attr.id}`,
            header: attr.label || attr.id,
            ...(attr.type === 'enum' && Array.isArray(attr.enumValues) ? { enumValues: attr.enumValues } : {})
        });
    }
    return base;
}

function flattenReqRow(req, spec) {
    const row = {
        reqId: req.reqId,
        sectionTitle: req.sectionTitle || '',
        text: req.text || '',
        priority: req.priority || '',
        verificationMethod: req.verificationMethod || '',
        rationale: req.rationale || ''
    };
    const customAttrs = req.customAttributes || {};
    for (const attr of spec?.customAttributes || []) {
        row[`attr_${attr.id}`] = customAttrs[attr.id] ?? '';
    }
    return row;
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

    const reqs = extractCanonicalRequirements(doc, spec);
    const columns = buildColumnsForSpec(spec);
    const rows = reqs.map((r) => flattenReqRow(r, spec));

    const outPath = path.resolve(
        options.out || `${slugifyTitle(doc.projectTitle || analysisId)}.${fmt}`
    );

    if (fmt === 'xlsx') {
        const sheets = [
            {
                name: 'Document Control',
                columns: [{ key: 'field', header: 'Field' }, { key: 'value', header: 'Value' }],
                rows: [
                    { field: 'Analysis ID', value: analysisId },
                    { field: 'Title', value: doc.projectTitle || 'Untitled' },
                    { field: 'Format', value: spec.name || spec.id },
                    { field: 'Requirement Count', value: String(reqs.length) }
                ]
            },
            {
                name: 'Requirements',
                columns,
                rows
            }
        ];

        for (const sec of spec.sections || []) {
            if ((sec.kind === 'table' || sec.kind === 'traceability-matrix') && Array.isArray(doc[sec.id]) && doc[sec.id].length > 0) {
                const secCols = Array.isArray(sec.columns) && sec.columns.length > 0
                    ? sec.columns.map((c) => ({
                        key: c.id,
                        header: c.label || c.id,
                        ...(c.type === 'enum' && Array.isArray(c.enumValues) ? { enumValues: c.enumValues } : {})
                    }))
                    : Object.keys(doc[sec.id][0] || {}).map((k) => ({ key: k, header: k }));
                sheets.push({
                    name: sec.title || sec.id,
                    columns: secCols,
                    rows: doc[sec.id]
                });
            }
        }

        sheets.push({
            name: '_sra_meta',
            hidden: true,
            columns: [{ key: 'k', header: 'Key' }, { key: 'v', header: 'Value' }],
            rows: [
                { k: 'analysisId', v: String(analysisId) },
                { k: 'formatId', v: String(spec.id || 'ieee830') }
            ]
        });

        const bytes = buildXlsxWorkbook(sheets);
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, bytes);
    } else if (fmt === 'reqif') {
        const xml = serializeReqIf({
            identifier: analysisId,
            projectTitle: doc.projectTitle || 'Untitled Specification',
            formatName: spec.name || spec.id,
            requirements: reqs,
            customAttributeKeys: (spec.customAttributes || []).map((a) => a.label || a.id)
        });
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, xml, 'utf8');
    } else {
        const headers = columns.map((c) => c.header);
        const matrixRows = rows.map((r) => columns.map((c) => r[c.key] ?? ''));
        const csvText = serializeDelimitedTable(headers, matrixRows, {
            delimiter: fmt === 'tsv' ? '\t' : ','
        });
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, csvText, 'utf8');
    }

    if (options.json) {
        logger.json({ analysisId, format: fmt, outPath, requirements: reqs.length });
    } else {
        logger.success(`Exported ${reqs.length} requirement(s) to ${outPath} (${fmt.toUpperCase()})`);
    }
    return { analysisId, format: fmt, outPath, requirements: reqs.length };
}
