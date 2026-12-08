import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseXlsxWorkbook } from '../src/lib/contracts/xlsx.js';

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
});
