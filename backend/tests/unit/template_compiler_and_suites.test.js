import { jest } from '@jest/globals';
import { buildXlsxWorkbook } from '../../src/contracts/xlsx.js';

const mockCreatedTemplates = [];
const mockPrisma = {
    project: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn()
    },
    analysis: {
        create: jest.fn(),
        findMany: jest.fn()
    },
    analysisSuite: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn()
    },
    crossDocRequirementTrace: {
        createMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn()
    },
    documentSuiteBlueprint: {
        findUnique: jest.fn()
    },
    documentTemplate: {
        findUnique: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn()
    },
    organization: {
        findUnique: jest.fn()
    },
    team: {
        findUnique: jest.fn()
    },
    organizationMember: {
        findUnique: jest.fn()
    },
    auditLog: {
        create: jest.fn().mockResolvedValue({})
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({
    resetCollabEpochTx: jest.fn().mockResolvedValue({ docEpoch: 'ep-suite-1', contentRevision: 1 }),
    publishRoomEvent: jest.fn().mockResolvedValue(undefined)
}));
jest.unstable_mockModule('../../src/services/templateService.js', () => ({
    createTemplate: jest.fn(async (_userId, data) => {
        const created = { id: `tpl-${mockCreatedTemplates.length + 1}`, ...data, version: 1 };
        mockCreatedTemplates.push(created);
        return created;
    }),
    resolveEffectiveFormatSpec: jest.fn(async ({ formatId }) => {
        const { getFormat } = await import('../../src/formats/index.js');
        const spec = getFormat(formatId || 'ieee830');
        return {
            spec,
            templateId: null,
            templateVersion: 1,
            documentCategory: spec.category || 'SRS'
        };
    })
}));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertOrgAccess: jest.fn().mockResolvedValue({ role: 'ORG_ADMIN' }),
    assertOrgCapability: jest.fn().mockResolvedValue({ role: 'ORG_ADMIN' }),
    assertProjectAccess: jest.fn().mockResolvedValue({ role: 'OWNER', project: { id: 'proj-suite-1', organizationId: 'org-1' } }),
    assertTeamAccess: jest.fn().mockResolvedValue({ role: 'EDITOR' }),
    invalidateProjectMembersCaches: jest.fn().mockResolvedValue(undefined),
    organizationAccessWhere: jest.fn((userId) => ({ members: { some: { userId } } })),
    projectAccessWhere: jest.fn((userId) => ({ userId }))
}));

const { compileUploadedTemplate } = await import('../../src/services/templateCompilerService.js');
const { createSuite, generateSuiteNode, resolveSuiteTrace } = await import('../../src/services/suiteService.js');

describe('Phase 5: Template Compiler & Multi-Document Suite Orchestration', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockCreatedTemplates.length = 0;
        mockPrisma.$transaction.mockImplementation(async (cb) => cb(mockPrisma));
    });

    it('compiles an uploaded multi-sheet .xlsx company template into valid FormatSpecV2', async () => {
        const xlsxBytes = buildXlsxWorkbook([
            {
                name: 'Document Control',
                columns: [{ key: 'field', header: 'Field' }, { key: 'value', header: 'Value' }],
                rows: [
                    { field: 'System Owner', value: 'QA Validation' },
                    { field: 'Effective Date', value: '2026-12-01' }
                ]
            },
            {
                name: 'IQ Test Scripts',
                columns: [
                    { key: 'testId', header: 'Test ID' },
                    { key: 'step', header: 'Execution Step' },
                    { key: 'result', header: 'Execution Result' },
                    { key: 'date', header: 'Run Date' }
                ],
                rows: [
                    { testId: 'IQ-01', step: 'Verify server rack power', result: 'Pass', date: '2026-12-01' },
                    { testId: 'IQ-02', step: 'Verify backup UPS', result: 'Fail', date: '2026-12-02' },
                    { testId: 'IQ-03', step: 'Verify audit clock sync', result: 'Pending', date: '2026-12-03' }
                ]
            },
            {
                name: 'Traceability Matrix',
                columns: [{ key: 'sourceReqId', header: 'Source Req ID' }, { key: 'targetReqId', header: 'Target Req ID' }],
                rows: [{ sourceReqId: 'URS-1', targetReqId: 'IQ-01' }]
            }
        ]);

        const compiled = await compileUploadedTemplate({
            userId: 'user-1',
            filename: 'pharma_iq_template.xlsx',
            base64Data: Buffer.from(xlsxBytes).toString('base64'),
            category: 'IQ',
            scope: 'ORGANIZATION',
            organizationId: 'org-1',
            save: true
        });

        expect(compiled.saved).toBe(true);
        expect(compiled.template.category).toBe('IQ');
        expect(compiled.template.exportProfileJson.defaultIdPrefix).toBe('IQ');
        const sections = compiled.template.formatSpecJson.sections;
        expect(sections.find((s) => s.kind === 'group' && s.title === 'Document Control')).toBeDefined();
        const tableSec = sections.find((s) => s.kind === 'table');
        expect(tableSec).toBeDefined();
        const resultCol = tableSec.columns.find((c) => c.id === 'executionResult');
        expect(resultCol.type).toBe('enum');
        expect(resultCol.enumValues).toEqual(['Pass', 'Fail', 'Pending']);
        expect(sections.some((s) => s.kind === 'traceability-matrix')).toBe(true);
    });

    it('compiles a Markdown outline template preview without persisting when save=false', async () => {
        const md = `# 1 Scope & Purpose\n\n# 2 Functional Requirements\n\n# 3 Traceability Matrix\n`;
        const compiled = await compileUploadedTemplate({
            userId: 'user-1',
            filename: 'vendor-urs.md',
            textData: md,
            category: 'URS',
            save: false
        });

        expect(compiled.saved).toBe(false);
        expect(compiled.templateCandidate.category).toBe('URS');
        const sections = compiled.templateCandidate.formatSpecJson.sections;
        expect(sections.map((s) => s.kind)).toEqual(['prose', 'requirement-group', 'traceability-matrix']);
    });

    it('creates a GAMP 5 validation suite, generates upstream URS then downstream FRS with CrossDocRequirementTrace, and resolves suspect links', async () => {
        mockPrisma.project.create.mockResolvedValue({ id: 'proj-suite-1', name: 'LIMS Suite Workspace' });
        let storedSuite = null;
        mockPrisma.analysisSuite.create.mockImplementation(async ({ data }) => {
            storedSuite = {
                id: 'suite-1',
                ...data,
                project: { id: data.projectId, name: 'LIMS Suite Workspace' }
            };
            return storedSuite;
        });

        const createdSuite = await createSuite('user-1', {
            name: 'LIMS GAMP 5 Pack',
            blueprintId: 'gamp5-validation',
            organizationId: 'org-1',
            systemBrief: '21 CFR Part 11 compliant laboratory information system'
        });

        expect(createdSuite.id).toBe('suite-1');
        expect(createdSuite.nodesJson.slots.map((s) => s.slotKey)).toEqual(['urs', 'frs', 'ds', 'iq', 'oq', 'pq', 'rtm']);
        // A built-in blueprint has no database row: writing its id would violate the foreign key.
        const stored = mockPrisma.analysisSuite.create.mock.calls[0][0].data;
        expect(stored.blueprintId).toBeNull();
        expect(stored.blueprintSnapshot.blueprintSlug).toBe('gamp5-validation');

        // Generate URS node first
        const createdDocs = [];
        mockPrisma.analysisSuite.findUnique.mockImplementation(async () => ({
            ...storedSuite,
            documents: createdDocs,
            traces: []
        }));
        mockPrisma.analysis.create.mockImplementation(async ({ data }) => {
            const doc = { ...data, updatedAt: new Date() };
            createdDocs.unshift(doc);
            return doc;
        });
        mockPrisma.analysisSuite.update.mockImplementation(async ({ data }) => {
            storedSuite = { ...storedSuite, ...data };
            return storedSuite;
        });

        const ursGen = await generateSuiteNode('user-1', 'suite-1', 'urs');
        expect(ursGen.slotKey).toBe('urs');
        expect(ursGen.analysis.suiteSlotKey).toBe('urs');

        // Generate FRS downstream node deriving from URS
        mockPrisma.crossDocRequirementTrace.createMany.mockResolvedValue({ count: 1 });
        const frsGen = await generateSuiteNode('user-1', 'suite-1', 'frs');
        expect(frsGen.slotKey).toBe('frs');
        expect(mockPrisma.crossDocRequirementTrace.createMany).toHaveBeenCalledTimes(1);
        const traceRows = mockPrisma.crossDocRequirementTrace.createMany.mock.calls[0][0].data;
        expect(traceRows[0].upstreamAnalysisId).toBe(ursGen.analysis.id);
        expect(traceRows[0].downstreamAnalysisId).toBe(frsGen.analysis.id);
        expect(traceRows[0].isSuspect).toBe(false);

        // Reject cross-tenant teamId when creating a suite inside org-1
        mockPrisma.team.findUnique.mockResolvedValueOnce({ id: 'team-foreign', organizationId: 'org-2' });
        await expect(
            createSuite('user-1', {
                name: 'Cross-Tenant Attempt',
                blueprintId: 'gamp5-validation',
                organizationId: 'org-1',
                teamId: 'team-foreign'
            })
        ).rejects.toThrow(/does not belong/i);

        // Resolve a suspect trace link
        mockPrisma.crossDocRequirementTrace.findFirst.mockResolvedValue({
            id: 'trace-99',
            suiteId: 'suite-1',
            isSuspect: true
        });
        mockPrisma.crossDocRequirementTrace.update.mockResolvedValue({
            id: 'trace-99',
            suiteId: 'suite-1',
            isSuspect: false
        });

        const resolved = await resolveSuiteTrace('user-1', 'suite-1', 'trace-99', { isSuspect: false });
        expect(resolved.isSuspect).toBe(false);
        expect(mockPrisma.auditLog.create).toHaveBeenCalled();
    });
});
