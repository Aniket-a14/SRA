/** A document built on a custom template must never be read as IEEE-830. */
import { jest } from '@jest/globals';
import zlib from 'node:zlib';

const mockAccess = jest.fn();
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertAnalysisAccess: mockAccess,
    assertProjectAccess: jest.fn(),
    projectAccessWhere: jest.fn()
}));
jest.unstable_mockModule('../../src/services/baselineService.js', () => ({ getBaselineForAnalysis: jest.fn(async () => ({ state: 'DRAFT' })) }));
jest.unstable_mockModule('../../src/services/impactService.js', () => ({ analyzeChangeImpact: jest.fn() }));
jest.unstable_mockModule('../../src/services/templateService.js', () => ({ listTemplates: jest.fn() }));
jest.unstable_mockModule('../../src/services/suiteService.js', () => ({ getSuite: jest.fn() }));

const { buildContractsForAnalysis } = await import('../../src/services/codegen/index.js');
const { createChatSnapshot } = await import('../../src/utils/promptCompaction.js');
const { buildBackendMcpHandlers } = await import('../../src/routes/mcpRoutes.js');
const { parseXlsxWorkbook } = await import('../../src/contracts/xlsx.js');
const { parseReqIf } = await import('../../src/contracts/reqif.js');

const spec = {
    id: 'acme-lab', name: 'ACME Lab Spec', custom: true,
    sections: [
        { id: 'labNeeds', number: '1', title: 'Lab Needs', kind: 'requirement-group' },
        { id: 'checks', number: '2', title: 'Bench Checks', kind: 'table', columns: [{ id: 'check', label: 'Check' }, { id: 'expected', label: 'Expected' }] }
    ]
};
const doc = {
    formatId: 'acme-lab',
    formatSpecSnapshot: spec,
    projectTitle: 'Lab',
    labNeeds: [{ id: 'LAB-1', description: 'The bench shall record humidity.' }],
    checks: [{ check: 'CHK-1', expected: '40%' }]
};
const analysis = { id: 'ana-1', version: 1, resultJson: doc };

beforeEach(() => mockAccess.mockResolvedValue({ analysis }));

it('generates contracts from the template\'s requirements', () => {
    const bundle = buildContractsForAnalysis(analysis, 'openapi');
    expect(bundle.formatId).toBe('acme-lab');
    expect(bundle.requirements.map((r) => r.reqId)).toEqual(['LAB-1']);
});

it('puts the template\'s sections into the chat prompt', () => {
    expect(JSON.stringify(createChatSnapshot(doc))).toContain('record humidity');
});

it('reads them over MCP', async () => {
    const result = await buildBackendMcpHandlers('user-1').getSpec({ analysisId: 'ana-1' });
    expect(result.formatId).toBe('acme-lab');
    expect(result.requirements).toHaveLength(1);
});

it.each(['csv', 'tsv', 'reqif', 'xlsx'])('exports requirements and table rows over MCP as %s', async (format) => {
    const out = await buildBackendMcpHandlers('user-1').exportTable({ analysisId: 'ana-1', format });
    let text = out.content;
    if (format === 'xlsx') {
        const workbook = await parseXlsxWorkbook(Buffer.from(out.base64, 'base64'), { inflateRaw: (p) => zlib.inflateRawSync(p) });
        expect(workbook.sheets.map((s) => s.name)).toEqual(['Requirements', 'Bench Checks']);
        text = JSON.stringify(workbook.sheets.map((s) => s.records));
    } else if (format === 'reqif') {
        text = JSON.stringify(parseReqIf(out.content).requirements);
    }
    expect(text).toContain('LAB-1');
    expect(text).toContain('CHK-1');
});
