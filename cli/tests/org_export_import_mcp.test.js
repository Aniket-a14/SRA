import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseXlsxWorkbook } from '../src/lib/contracts/xlsx.js';
import { parseDelimitedTable } from '../src/lib/contracts/spreadsheet.js';
import { parseReqIf } from '../src/lib/contracts/reqif.js';
import { mergeSheetRecords, reqIfToRecords, ROW_KEY_HEADER } from '../src/lib/contracts/sheet.js';
import { getFallbackFormatSpec } from '../src/lib/formats.js';
import { logger } from '../src/utils/logger.js';

const mockGet = jest.fn();
const mockPut = jest.fn();
const mockPost = jest.fn();
const mockConfigLoad = jest.fn();
const mockConfigSave = jest.fn();

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api: { get: mockGet, put: mockPut, post: mockPost },
    describeError: (e) => e?.message || 'err'
}));

jest.unstable_mockModule('../src/config/config-manager.js', () => ({
    configManager: {
        load: mockConfigLoad,
        save: mockConfigSave
    }
}));

const { exportSpec } = await import('../src/commands/export.js');
const { importArtifact } = await import('../src/commands/import.js');
const { templatesCommand } = await import('../src/commands/templates.js');
const { buildCliMcpHandlers } = await import('../src/commands/mcp.js');
const { createSraMcpServer } = await import('../src/lib/contracts/mcpServer.js');

describe('Phase 5 CLI & MCP: Export, Import, Templates & Suite Traceability', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        process.exitCode = undefined;
        mockConfigLoad.mockResolvedValue({ analysisId: 'ana-1' });
    });

    test('exportSpec exports multi-sheet .xlsx, .csv, and .reqif from analysis', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-cli-export-'));
        try {
            const sampleDoc = {
                formatId: 'ieee830',
                projectTitle: 'Bioreactor Control',
                systemFeatures: [
                    {
                        name: 'Thermal Regulation',
                        functionalRequirements: [
                            { id: 'FR-1', description: 'Maintain 37C +/- 0.2C', priority: 'Must', verificationMethod: 'Test' }
                        ]
                    }
                ]
            };
            mockGet.mockResolvedValue({ data: { id: 'ana-1', resultJson: sampleDoc } });

            const xlsxOut = path.join(tmpDir, 'bioreactor.xlsx');
            await exportSpec({ analysis: 'ana-1', format: 'xlsx', out: xlsxOut, json: true });
            const xlsxBytes = new Uint8Array(await fs.readFile(xlsxOut));
            const parsed = await parseXlsxWorkbook(xlsxBytes);
            const reqSheet = parsed.sheets.find((s) => s.name === 'Requirements');
            expect(reqSheet).toBeDefined();
            expect(reqSheet.records[0]['Requirement ID']).toBe('FR-1');

            const csvOut = path.join(tmpDir, 'bioreactor.csv');
            await exportSpec({ analysis: 'ana-1', format: 'csv', out: csvOut, json: true });
            const csvText = await fs.readFile(csvOut, 'utf8');
            expect(csvText).toContain('FR-1');
            expect(csvText).toContain('Maintain 37C');

            const reqifOut = path.join(tmpDir, 'bioreactor.reqif');
            await exportSpec({ analysis: 'ana-1', format: 'reqif', out: reqifOut, json: true });
            const reqifText = await fs.readFile(reqifOut, 'utf8');
            expect(reqifText).toContain('<REQ-IF');
            expect(reqifText).toContain('FR-1');
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('importArtifact supports new import and --merge against existing analysis', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-cli-import-'));
        try {
            const filePath = path.join(tmpDir, 'urs.csv');
            await fs.writeFile(filePath, 'Requirement ID,Description\nURS-1,Support SSO\n', 'utf8');

            mockPost.mockResolvedValueOnce({
                data: { analysis: { id: 'ana-new' }, idPreservationReport: { sourceCount: 1, preservedCount: 1 } }
            });
            const created = await importArtifact(filePath, { org: 'org-1', infer: true, json: true });
            expect(created.analysis.id).toBe('ana-new');
            expect(mockPost).toHaveBeenCalledWith(
                '/api/analyze/import',
                expect.objectContaining({ filename: 'urs.csv', organizationId: 'org-1', inferCustomTemplate: true })
            );

            mockPost.mockResolvedValueOnce({
                data: { diffSummary: { added: [{ reqId: 'URS-2' }], modified: [], unchangedCount: 2 } }
            });
            const merged = await importArtifact(filePath, { merge: true, analysis: 'ana-1', dryRun: true, json: true });
            expect(merged.diffSummary.added).toHaveLength(1);
            expect(mockPost).toHaveBeenCalledWith(
                '/api/analyze/ana-1/import-merge',
                expect.objectContaining({ filename: 'urs.csv', dryRun: true })
            );
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('templatesCommand lists and compiles uploaded templates, and MCP registers new tools', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-cli-tpl-'));
        try {
            mockGet.mockResolvedValueOnce({
                data: { templates: [{ id: 't1', slug: 'gamp5-urs', name: 'GAMP 5 URS', category: 'URS', scope: 'SYSTEM', version: 1 }] }
            });
            const listed = await templatesCommand({ json: true });
            expect(listed.length).toBe(1);

            const tplFile = path.join(tmpDir, 'iq-template.csv');
            await fs.writeFile(tplFile, 'Test ID,Step,Status\nIQ-1,Check power,Pass\n', 'utf8');
            mockPost.mockResolvedValueOnce({
                data: { saved: true, template: { name: 'IQ Standard', category: 'IQ', formatSpecJson: { sections: [{ id: 's1' }] } } }
            });
            const compiled = await templatesCommand({ compile: tplFile, org: 'org-1', category: 'IQ', save: true, json: true });
            expect(compiled.saved).toBe(true);

            const handlers = buildCliMcpHandlers();
            mockGet
                .mockResolvedValueOnce({ data: { templates: [{ slug: 'gamp5-urs' }] } })
                .mockResolvedValueOnce({ data: { resultJson: { formatId: 'ieee830', systemFeatures: [] } } })
                .mockResolvedValueOnce({ data: { suite: { id: 'suite-1', name: 'V-Model', suspectCount: 1, slots: [], traces: [{ id: 'tr-1', isSuspect: true }] } } });

            const tplRes = await handlers.listTemplates({ organizationId: 'org-1' });
            expect(tplRes.templates).toHaveLength(1);

            const expRes = await handlers.exportTable({ analysisId: 'ana-1', format: 'csv' });
            expect(expRes.format).toBe('csv');

            const suiteRes = await handlers.getSuiteTraces({ suiteId: 'suite-1' });
            expect(suiteRes.suspectCount).toBe(1);

            const server = createSraMcpServer({ handlers, scopes: ['read', 'write'] });
            expect(server).toBeDefined();
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('MCP exportTable keeps table sections in every format', async () => {
        const doc = {
            formatId: 'iq',
            projectTitle: 'Skid IQ',
            testScripts: [{ testId: 'IQ-1', action: 'Check 24V supply', expectedResult: '24V', passFail: 'Pass' }]
        };
        mockGet.mockResolvedValue({ data: { id: 'ana-iq', resultJson: doc } });
        const handlers = buildCliMcpHandlers();

        for (const format of ['csv', 'tsv', 'reqif']) {
            const result = await handlers.exportTable({ analysisId: 'ana-iq', format });
            expect(result.rowCount).toBe(1);
            expect(result.content).toContain('Check 24V supply');
        }
        const xlsx = await handlers.exportTable({ analysisId: 'ana-iq', format: 'xlsx' });
        const parsed = await parseXlsxWorkbook(new Uint8Array(Buffer.from(xlsx.base64, 'base64')));
        expect(JSON.stringify(parsed.sheets)).toContain('Check 24V supply');
    });

    test('exportSpec uses shared sheet builders for table docs, writes _sra_meta specSnapshotJson, and refuses overwrite without --force', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-cli-export-table-'));
        try {
            const iqDoc = {
                formatId: 'iq',
                projectTitle: 'Skid IQ',
                hardwareSoftwareInventory: [
                    { component: 'PLC', expectedVersion: '4.1', actualVersion: '4.1', status: 'Pass' }
                ],
                testScripts: [
                    { testId: 'IQ-1', upstreamReqId: 'DS-1', action: 'Check 24V supply', expectedResult: '24V', passFail: 'Pass', evidenceRef: 'EV-1' }
                ],
                discrepancyLog: []
            };
            const iqSpec = getFallbackFormatSpec('iq');
            mockGet.mockResolvedValue({ data: { id: 'ana-iq', resultJson: iqDoc } });

            // XLSX: includes Document Control, table tabs with ROW_KEY_HEADER, and hidden _sra_meta with key/value + specSnapshotJson
            const xlsxOut = path.join(tmpDir, 'skid-iq.xlsx');
            await exportSpec({ analysis: 'ana-iq', format: 'xlsx', out: xlsxOut, json: true });
            const parsed = await parseXlsxWorkbook(new Uint8Array(await fs.readFile(xlsxOut)));
            expect(parsed.sheets.some((s) => s.name === 'Document Control')).toBe(true);
            const metaSheet = parsed.sheets.find((s) => s.name === '_sra_meta');
            expect(metaSheet?.hidden).toBe(true);
            const snapRow = metaSheet?.records.find((r) => r.key === 'specSnapshotJson');
            expect(snapRow?.value).toBeTruthy();
            expect(JSON.parse(snapRow.value).id).toBe('iq');

            const testSheet = parsed.sheets.find((s) => s.headers.includes('Verification Step'));
            expect(testSheet?.headers).toContain(ROW_KEY_HEADER);
            const reqSheet = parsed.sheets.find((s) => s.name === 'Requirements');
            const xlsxMerged = mergeSheetRecords(iqDoc, iqSpec, {
                rows: reqSheet?.records || [],
                tables: parsed.sheets.filter((s) => s !== reqSheet && !s.hidden)
            });
            expect(xlsxMerged.added).toEqual([]);
            expect(xlsxMerged.modified).toEqual([]);

            // CSV: carries table rows and merges back cleanly
            const csvOut = path.join(tmpDir, 'skid-iq.csv');
            await exportSpec({ analysis: 'ana-iq', format: 'csv', out: csvOut, json: true });
            const csvText = await fs.readFile(csvOut, 'utf8');
            expect(csvText).toContain('Check 24V supply');
            const csvMerged = mergeSheetRecords(iqDoc, iqSpec, { rows: parseDelimitedTable(csvText).records });
            expect(csvMerged.added).toEqual([]);
            expect(csvMerged.modified).toEqual([]);

            // ReqIF: carries table rows and merges back cleanly
            const reqifOut = path.join(tmpDir, 'skid-iq.reqif');
            await exportSpec({ analysis: 'ana-iq', format: 'reqif', out: reqifOut, json: true });
            const parsedReqIf = parseReqIf(await fs.readFile(reqifOut, 'utf8'));
            const reqifMerged = mergeSheetRecords(iqDoc, iqSpec, { rows: reqIfToRecords(parsedReqIf) });
            expect(reqifMerged.added).toEqual([]);
            expect(reqifMerged.modified).toEqual([]);

            // Refuse to overwrite existing file without --force
            await fs.writeFile(csvOut, 'SENTINEL', 'utf8');
            process.exitCode = undefined;
            const errSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
            try {
                await exportSpec({ analysis: 'ana-iq', format: 'csv', out: csvOut, json: true });
                expect(process.exitCode).toBe(1);
                expect(await fs.readFile(csvOut, 'utf8')).toBe('SENTINEL');

                // Overwrite succeeds when --force is passed
                process.exitCode = undefined;
                await exportSpec({ analysis: 'ana-iq', format: 'csv', out: csvOut, force: true, json: true });
                expect(process.exitCode).toBeUndefined();
                expect(await fs.readFile(csvOut, 'utf8')).toContain('Check 24V supply');
            } finally {
                errSpy.mockRestore();
            }
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('importArtifact only links config with --link (identically with/without --json), reports unchanged merges and unapplied entries, and CLI help drops gamp5-urs', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-cli-import-link-'));
        const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
        const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
        const successSpy = jest.spyOn(logger, 'success').mockImplementation(() => {});
        const jsonSpy = jest.spyOn(logger, 'json').mockImplementation(() => {});
        try {
            const filePath = path.join(tmpDir, 'urs.csv');
            await fs.writeFile(filePath, 'Requirement ID,Description\nURS-1,Support SSO\n', 'utf8');

            // Without --link: never saves sra.config.json (both non-json and --json)
            mockPost.mockResolvedValueOnce({ data: { analysis: { id: 'ana-no-link-1' } } });
            await importArtifact(filePath, { json: false });
            mockPost.mockResolvedValueOnce({ data: { analysis: { id: 'ana-no-link-2' } } });
            await importArtifact(filePath, { json: true });
            expect(mockConfigSave).not.toHaveBeenCalled();

            // With --link: saves sra.config.json in BOTH non-json and --json modes
            mockPost.mockResolvedValueOnce({ data: { analysis: { id: 'ana-link-1' } } });
            await importArtifact(filePath, { link: true, json: false });
            mockPost.mockResolvedValueOnce({ data: { analysis: { id: 'ana-link-2' } } });
            await importArtifact(filePath, { link: true, json: true });
            expect(mockConfigSave).toHaveBeenNthCalledWith(1, { analysisId: 'ana-link-1' });
            expect(mockConfigSave).toHaveBeenNthCalledWith(2, { analysisId: 'ana-link-2' });

            // Merge returning { unchanged: true } with unapplied entries
            mockPost.mockResolvedValueOnce({
                data: {
                    unchanged: true,
                    diffSummary: {
                        added: [],
                        modified: [],
                        unchangedCount: 3,
                        unapplied: [{ reqId: 'FR-1', field: 'priority', reason: 'plain text only' }]
                    }
                }
            });
            await importArtifact(filePath, { merge: true, analysis: 'ana-1', json: false });
            expect(infoSpy).toHaveBeenCalledWith(expect.stringMatching(/Nothing changed/i));
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('FR-1'));
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('priority'));
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('plain text only'));

            // Verify CLI entry point options and help text
            const binSource = await fs.readFile(new URL('../src/program.js', import.meta.url), 'utf8');
            expect(binSource).not.toContain('gamp5-urs');
            expect(binSource).toContain("'--link'");
            expect(binSource).toContain("'--force'");
        } finally {
            infoSpy.mockRestore();
            warnSpy.mockRestore();
            successSpy.mockRestore();
            jsonSpy.mockRestore();
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });
});
