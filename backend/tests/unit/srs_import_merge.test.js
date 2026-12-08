import { jest } from '@jest/globals';
import { buildXlsxWorkbook } from '../../src/contracts/xlsx.js';
import { serializeDelimitedTable } from '../../src/contracts/spreadsheet.js';
import { serializeReqIf } from '../../src/contracts/reqif.js';

const mockPrisma = {
    analysis: {
        create: jest.fn(),
        update: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn()
    },
    project: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn()
    },
    analysisSourceArtifact: {
        create: jest.fn()
    },
    analysisCollabDoc: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn()
    },
    analysisComment: {
        updateMany: jest.fn()
    },
    crossDocRequirementTrace: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 })
    },
    analysisBaseline: {
        findUnique: jest.fn().mockResolvedValue(null)
    },
    auditLog: {
        create: jest.fn().mockResolvedValue({})
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({
    resetCollabEpochTx: jest.fn().mockResolvedValue({ docEpoch: 'ep-1', contentRevision: 1 }),
    publishRoomEvent: jest.fn().mockResolvedValue(undefined)
}));

const { importExistingSrs, importMergeAnalysis, evolveAnalysis } = await import('../../src/services/srsImportService.js');

describe('Phase 4: Existing SRS Upload, Hydration, Custom Structure Inference & Merge Updates', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockPrisma.$transaction.mockImplementation(async (cb) => cb(mockPrisma));
        mockPrisma.analysisSourceArtifact.create.mockResolvedValue({ id: 'art-1' });
        mockPrisma.crossDocRequirementTrace.updateMany.mockResolvedValue({ count: 0 });
    });

    it('imports a multi-sheet .xlsx specification with 100% ID preservation and infers custom tables', async () => {
        const xlsxBytes = buildXlsxWorkbook([
            {
                name: 'Document Control',
                columns: [{ key: 'field', header: 'Field' }, { key: 'value', header: 'Value' }],
                rows: [{ field: 'Project Title', value: 'Cryo Chamber Control' }]
            },
            {
                name: 'Requirements',
                columns: [
                    { key: 'reqId', header: 'Requirement ID' },
                    { key: 'description', header: 'Description' },
                    { key: 'verificationMethod', header: 'Verification Method' },
                    { key: 'priority', header: 'Priority' }
                ],
                rows: [
                    { reqId: 'URS-101', description: 'Chamber shall log temp every 5s.', verificationMethod: 'Test', priority: 'Must' },
                    { reqId: 'URS-102', description: 'Chamber shall alert on door open > 30s.', verificationMethod: 'Demonstration', priority: 'Should' }
                ]
            }
        ]);

        const preview = await importExistingSrs({
            userId: 'user-1',
            filename: 'cryo_urs.xlsx',
            base64Data: Buffer.from(xlsxBytes).toString('base64'),
            formatId: 'urs',
            dryRun: true
        });

        expect(preview.preview).toBe(true);
        expect(preview.idPreservationReport.preservedIds).toEqual(['URS-101', 'URS-102']);
        expect(preview.idPreservationReport.preservedRatio).toBe(1);

        // Also test "Infer Custom Structure from File" on arbitrary spreadsheet
        const inferred = await importExistingSrs({
            userId: 'user-1',
            filename: 'vendor_checklist.csv',
            textData: serializeDelimitedTable(
                ['Step ID', 'Equipment Tag', 'Expected State'],
                [['IQ-01', 'PLC-A', 'Firmware 4.2'], ['IQ-02', 'VALVE-9', 'Closed']]
            ),
            inferCustomTemplate: true,
            dryRun: true
        });
        expect(inferred.spec.sections.some((s) => s.kind === 'table' && s.columns?.length === 3)).toBe(true);
        expect(inferred.resultJson.formatSpecSnapshot).toBeDefined();
    });

    it('blocks XXE DOCTYPE/ENTITY payloads in .reqif imports and rejects malicious archives', async () => {
        await expect(importExistingSrs({
            userId: 'user-1',
            filename: 'evil.reqif',
            textData: '<?xml version="1.0"?><!DOCTYPE lol [<!ENTITY x SYSTEM "file:///etc/passwd">]><REQ-IF/>',
            dryRun: true
        })).rejects.toMatchObject({ statusCode: 400, code: 'XXE_REJECTED' });

        // Valid ReqIF round-trip preserves IDs
        const xml = serializeReqIf({
            projectTitle: 'Sensor Spec',
            requirements: [
                { reqId: 'REQ-90', description: 'Sample at 100Hz', verificationMethod: 'Test' }
            ]
        });
        const reqifPreview = await importExistingSrs({
            userId: 'user-1',
            filename: 'sensor.reqif',
            textData: xml,
            formatId: 'urs',
            dryRun: true
        });
        expect(reqifPreview.idPreservationReport.preservedIds).toEqual(['REQ-90']);
    });

    it('performs deterministic 3-way Excel merge (added + modified + unchanged) and delta evolve retaining untouched IDs', async () => {
        const baseDoc = {
            formatId: 'urs',
            formatName: 'User Requirements Specification (URS)',
            projectTitle: 'Pump Controller',
            userNeeds: [
                { id: 'URS-1', description: 'Pump shall regulate flow at 5 L/min.', verificationMethod: 'Test', priority: 'Must' },
                { id: 'URS-2', description: 'Pump shall stop on overpressure.', verificationMethod: 'Test', priority: 'Must' }
            ]
        };

        mockPrisma.analysis.findUnique.mockResolvedValue({
            id: 'ana-1',
            rootId: 'ana-1',
            userId: 'user-1',
            projectId: null,
            organizationId: null,
            version: 1,
            title: 'Pump Controller',
            inputText: 'Pump brief',
            resultJson: baseDoc,
            metadata: {}
        });
        mockPrisma.analysis.findFirst.mockResolvedValue({ version: 1 });
        mockPrisma.analysis.create.mockImplementation(async ({ data }) => ({ ...data, id: 'ana-2' }));

        const updatedCsv = serializeDelimitedTable(
            ['Requirement ID', 'Description', 'Priority'],
            [
                ['URS-1', 'Pump shall regulate flow at 8 L/min.', 'Must'],
                ['URS-2', 'Pump shall stop on overpressure.', 'Must'],
                ['URS-3', 'Pump shall log batch history.', 'Should']
            ]
        );

        const merged = await importMergeAnalysis({
            userId: 'user-1',
            analysisId: 'ana-1',
            filename: 'pump_updates.csv',
            textData: updatedCsv,
            dryRun: false
        });

        expect(merged.diffSummary.modified).toHaveLength(1);
        expect(merged.diffSummary.modified[0]).toMatchObject({ reqId: 'URS-1', field: 'description' });
        expect(merged.diffSummary.added).toHaveLength(1);
        expect(merged.diffSummary.added[0].reqId).toBe('URS-3');
        expect(merged.diffSummary.unchangedCount).toBe(1);
        expect(merged.analysis.version).toBe(2);

        // Delta evolve adds change-request item while preserving URS-1 and URS-2 100%
        const evolved = await evolveAnalysis({
            userId: 'user-1',
            analysisId: 'ana-1',
            changeRequest: 'Add audit log export every 24h',
            dryRun: true
        });
        expect(evolved.idPreservationReport.preservedIds).toEqual(['URS-1', 'URS-2']);
        expect(evolved.idPreservationReport.preservedRatio).toBe(1);

        // Enforce Approved Baseline Immutability on import-merge when inPlace=true
        mockPrisma.analysisBaseline.findUnique.mockResolvedValueOnce({ state: 'APPROVED' });
        await expect(
            importMergeAnalysis({
                userId: 'user-1',
                analysisId: 'ana-1',
                filename: 'pump_updates.csv',
                textData: updatedCsv,
                inPlace: true,
                dryRun: false
            })
        ).rejects.toThrow(/approved/i);
    });
});
