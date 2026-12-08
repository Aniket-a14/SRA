import { jest } from '@jest/globals';
import { buildXlsxWorkbook } from '../../src/contracts/xlsx.js';
import { serializeDelimitedTable } from '../../src/contracts/spreadsheet.js';
import { serializeReqIf } from '../../src/contracts/reqif.js';
import { buildReqIfPayload, buildSpecSheets } from '../../src/contracts/sheet.js';
import { getFormat } from '../../src/formats/index.js';

const mockPrisma = {
    analysis: { create: jest.fn(), update: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn() },
    project: { create: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn() },
    analysisSourceArtifact: { create: jest.fn() },
    analysisBaseline: { findUnique: jest.fn().mockResolvedValue(null) },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn()
};
const mockGenerate = jest.fn();
const mockKey = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({
    resetCollabEpochTx: jest.fn(),
    publishRoomEvent: jest.fn()
}));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({ resolveProviderKey: mockKey }));
jest.unstable_mockModule('../../src/services/providers/index.js', () => ({
    getAdapter: () => ({ generateContent: mockGenerate }),
    normalizeProvider: (p) => p || 'GEMINI',
    DEFAULT_MODELS: { GEMINI: 'test-model' }
}));

const { importExistingSrs, importMergeAnalysis, evolveAnalysis } = await import('../../src/services/srsImportService.js');

const urs = getFormat('urs');
const iq = getFormat('iq');
const baseDoc = () => ({
    formatId: 'urs',
    formatName: urs.name,
    projectTitle: 'Pump',
    userNeeds: [
        { id: 'URS-1', description: 'Pump shall regulate flow.', verificationMethod: 'Test', priority: 'High' },
        { id: 'URS-12', description: 'Pump shall stop on overpressure.', verificationMethod: 'Test' }
    ]
});
const stored = (resultJson = baseDoc()) => ({
    id: 'ana-1', rootId: 'ana-1', userId: 'user-1', projectId: null, version: 1,
    title: 'Pump', inputText: 'brief', resultJson, metadata: {}
});
const xlsxOf = (doc, spec, meta = null) => Buffer.from(buildXlsxWorkbook([
    ...buildSpecSheets(doc, spec),
    ...(meta ? [{
        name: '_sra_meta',
        hidden: true,
        columns: [{ key: 'key', header: 'key', preserveRaw: true }, { key: 'value', header: 'value', preserveRaw: true }],
        rows: meta
    }] : [])
])).toString('base64');

const iqDoc = {
    formatId: 'iq',
    infrastructureInventory: [{ component: 'Node.js', expected: '22', observed: '', status: '' }]
};
const iqSection = iq.sections.find((s) => s.kind === 'table');
iqDoc[iqSection.id] = [Object.fromEntries(iqSection.columns.map((c, i) => [c.id, c.enumValues ? c.enumValues.at(-1) : `v${i}`]))];

let mockAi;
beforeAll(() => { mockAi = process.env.MOCK_AI; });
afterAll(() => { process.env.MOCK_AI = mockAi; });

beforeEach(() => {
    jest.clearAllMocks();
    process.env.MOCK_AI = 'false';
    mockPrisma.$transaction.mockImplementation(async (cb) => cb(mockPrisma));
    mockPrisma.analysisSourceArtifact.create.mockResolvedValue({ id: 'art-1' });
    mockPrisma.analysisBaseline.findUnique.mockResolvedValue(null);
    mockPrisma.analysis.findUnique.mockResolvedValue(stored());
    mockPrisma.analysis.findFirst.mockResolvedValue({ version: 1 });
    mockPrisma.analysis.create.mockImplementation(async ({ data }) => ({ ...data, id: 'ana-2' }));
    mockKey.mockResolvedValue({ provider: 'GEMINI', apiKey: 'k', modelName: 'test-model' });
});

describe('import', () => {
    const preview = (input) => importExistingSrs({ userId: 'user-1', dryRun: true, ...input });

    it('refuses a format id that does not exist instead of falling back to IEEE', async () => {
        await expect(preview({ filename: 'a.csv', textData: 'Requirement ID,Description\nR-1,x', formatId: 'gamp5-urs' }))
            .rejects.toMatchObject({ statusCode: 400, code: 'UNKNOWN_FORMAT' });
    });

    it('uses the format an SRA workbook declares when none is chosen', async () => {
        const result = await preview({
            filename: 'iq.xlsx',
            base64Data: xlsxOf(iqDoc, iq, [{ key: 'formatId', value: 'iq' }, { key: 'specSnapshotJson', value: JSON.stringify(iq) }])
        });
        expect(result.spec.id).toBe('iq');
        expect(result.resultJson.formatSpecSnapshot).toBeUndefined();
        expect(result.resultJson[iqSection.id]).toEqual(iqDoc[iqSection.id]);
    });

    it('refuses a declared format it cannot read rather than guessing', async () => {
        await expect(preview({
            filename: 'x.xlsx',
            base64Data: xlsxOf(iqDoc, iq, [{ key: 'formatId', value: 'acme-special' }, { key: 'specSnapshotJson', value: '{"id":"acme-sp' }])
        })).rejects.toMatchObject({ statusCode: 400, code: 'UNKNOWN_FILE_FORMAT' });
    });

    it.each(['csv', 'reqif'])('fills table sections from a %s file instead of inventing requirements', async (kind) => {
        const { buildRequirementSheet } = await import('../../src/contracts/sheet.js');
        const sheet = buildRequirementSheet(iqDoc, iq);
        const textData = kind === 'csv'
            ? serializeDelimitedTable(sheet.columns.map((c) => c.header), sheet.rows.map((r) => sheet.columns.map((c) => r[c.key] ?? '')))
            : serializeReqIf(buildReqIfPayload(iqDoc, iq));
        const result = await preview({ filename: `iq.${kind}`, textData, formatId: 'iq' });
        expect(result.resultJson[iqSection.id]).toEqual(iqDoc[iqSection.id]);
        expect(result.idPreservationReport.preservedRatio).toBe(1);
    });

    it('reports values the format cannot hold', async () => {
        const result = await preview({
            filename: 'a.csv',
            textData: 'Requirement ID,Description,Rationale\nREQ-1,Sign in,Because',
            formatId: 'ieee830'
        });
        expect(result.warnings.join(' ')).toMatch(/could not be stored.*REQ-1 rationale/);
    });
});

describe('import-merge', () => {
    const merge = (textData, extra = {}) => importMergeAnalysis({
        userId: 'user-1', analysisId: 'ana-1', filename: 'edit.csv', textData, ...extra
    });

    it('creates no version when the file changes nothing', async () => {
        const result = await merge('Requirement ID,Description\nURS-1,Pump shall regulate flow.');
        expect(result).toMatchObject({ preview: false, unchanged: true });
        expect(result.analysis.id).toBe('ana-1');
        expect(mockPrisma.analysis.create).not.toHaveBeenCalled();
    });

    it('says when a typed verification method is not stored as typed', async () => {
        const result = await merge('Requirement ID,Description,Verification Method\nURS-1,Pump shall regulate flow.,Vibes');
        expect(result.diffSummary.modified[0]).toMatchObject({ field: 'verificationMethod', after: 'TBD' });
        expect(result.diffSummary.unapplied[0].reason).toMatch(/Vibes/);
    });

    it('applies edits made on a table tab of a workbook', async () => {
        mockPrisma.analysis.findUnique.mockResolvedValue(stored(structuredClone(iqDoc)));
        const edited = structuredClone(iqDoc);
        const column = iqSection.columns[2].id;
        edited[iqSection.id][0][column] = 'edited';
        const result = await importMergeAnalysis({
            userId: 'user-1', analysisId: 'ana-1', filename: 'iq.xlsx', base64Data: xlsxOf(edited, iq)
        });
        expect(result.diffSummary.added).toHaveLength(0);
        expect(result.diffSummary.modified).toHaveLength(1);
        expect(result.analysis.resultJson[iqSection.id][0][column]).toBe('edited');
    });
});

describe('evolve', () => {
    const evolve = (changeRequest = 'Tighten the flow tolerance', extra = {}) =>
        evolveAnalysis({ userId: 'user-1', analysisId: 'ana-1', changeRequest, ...extra });
    const reply = (userNeeds) => mockGenerate.mockResolvedValue(JSON.stringify({ userNeeds }));

    it.each([
        ['a provider failure', () => mockGenerate.mockRejectedValue(Object.assign(new Error('quota'), { statusCode: 429 })), { statusCode: 429 }],
        ['a missing key', () => mockKey.mockRejectedValue(Object.assign(new Error('No GEMINI API key'), { statusCode: 400 })), { statusCode: 400 }],
        ['prose instead of JSON', () => mockGenerate.mockResolvedValue('Sure! Here is'), { statusCode: 422, code: 'EVOLVE_INVALID_RESPONSE' }],
        ['JSON with no section', () => mockGenerate.mockResolvedValue('{"formatId":"ieee830"}'), { statusCode: 422 }]
    ])('surfaces %s and saves nothing', async (_name, arrange, expected) => {
        arrange();
        await expect(evolve()).rejects.toMatchObject(expected);
        expect(mockPrisma.analysis.create).not.toHaveBeenCalled();
    });

    it('rejects a reply that drops requirements the request did not name', async () => {
        reply([{ id: 'URS-12', description: 'Pump shall stop on overpressure.' }]);
        await expect(evolve('Remove URS-12')).rejects.toMatchObject({ statusCode: 422, code: 'REQUIREMENT_IDS_LOST' });
        expect(mockPrisma.analysis.create).not.toHaveBeenCalled();
    });

    it('asks once more, naming what was dropped, and saves the complete answer', async () => {
        mockGenerate
            .mockResolvedValueOnce(JSON.stringify({ userNeeds: [{ id: 'URS-13', description: 'New need.' }] }))
            .mockResolvedValueOnce(JSON.stringify({ userNeeds: [...baseDoc().userNeeds, { id: 'URS-13', description: 'New need.' }] }));
        const result = await evolve();
        expect(mockGenerate).toHaveBeenCalledTimes(2);
        expect(mockGenerate.mock.calls[1][0].prompt).toContain('URS-1, URS-12');
        expect(result.analysis.resultJson.userNeeds.map((n) => n.id)).toEqual(['URS-1', 'URS-12', 'URS-13']);
    });

    it('stops after one correction', async () => {
        reply([{ id: 'URS-13', description: 'New need.' }]);
        await expect(evolve()).rejects.toMatchObject({ code: 'REQUIREMENT_IDS_LOST' });
        expect(mockGenerate).toHaveBeenCalledTimes(2);
        expect(mockPrisma.analysis.create).not.toHaveBeenCalled();
    });

    it('allows removing a requirement the request names', async () => {
        reply([{ id: 'URS-12', description: 'Pump shall stop on overpressure.' }]);
        const result = await evolve('Remove URS-1.');
        expect(result.analysis.resultJson.userNeeds).toHaveLength(1);
    });

    it('sends the whole document, however long', async () => {
        const doc = baseDoc();
        doc.userNeeds.push({ id: 'URS-99', description: `${'x'.repeat(60000)} END-MARKER` });
        mockPrisma.analysis.findUnique.mockResolvedValue(stored(doc));
        reply(doc.userNeeds);
        await evolve();
        expect(mockGenerate.mock.calls[0][0].prompt).toContain('END-MARKER');
    });

    it('refuses a document larger than the model can read', async () => {
        mockKey.mockResolvedValue({ provider: 'GEMINI', apiKey: 'k', modelName: 'm', inputTokenLimit: 10 });
        await expect(evolve()).rejects.toMatchObject({ statusCode: 422, code: 'DOCUMENT_TOO_LARGE' });
        expect(mockGenerate).not.toHaveBeenCalled();
    });

    it('allocates the new version inside a transaction', async () => {
        const tx = { analysis: mockPrisma.analysis };
        mockPrisma.$transaction.mockImplementation(async (cb) => cb(tx));
        reply(baseDoc().userNeeds);
        await evolve();
        expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockPrisma.analysis.create).toHaveBeenCalledTimes(1);
    });
});

describe('evolve errors as the client sees them', () => {
    it('keeps the explanation instead of calling the provider unavailable', async () => {
        const { sanitizeError } = await import('../../src/utils/errorSanitizer.js');
        mockGenerate.mockResolvedValue('not json');
        const error = await evolveAnalysis({ userId: 'user-1', analysisId: 'ana-1', changeRequest: 'x' }).catch((e) => e);
        expect(sanitizeError(error)).toMatchObject({ code: 'EVOLVE_INVALID_RESPONSE', message: expect.stringMatching(/Nothing was saved/) });
    });
});
