import { jest } from '@jest/globals';
import { BUILTIN_SUITE_BLUEPRINTS, getFormat } from '../../src/formats/index.js';

const mockPrisma = {
    analysis: { create: jest.fn(), findFirst: jest.fn() },
    analysisSuite: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    crossDocRequirementTrace: { createMany: jest.fn(), findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn()
};
const mockProjectAccess = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({ resetCollabEpochTx: jest.fn(), publishRoomEvent: jest.fn() }));
jest.unstable_mockModule('../../src/services/templateService.js', () => ({
    resolveEffectiveFormatSpec: jest.fn(async ({ formatId }) => ({ spec: getFormat(formatId), templateId: null, templateVersion: 1 }))
}));
jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({ auditOrgAction: jest.fn() }));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertOrgAccess: jest.fn(),
    assertOrgCapability: jest.fn(),
    assertProjectAccess: mockProjectAccess,
    assertTeamAccess: jest.fn(),
    invalidateProjectMembersCaches: jest.fn(),
    projectAccessWhere: jest.fn((userId) => ({ visibleTo: userId }))
}));

const { generateSuiteNode, getSuite, listSuites, resolveSuiteTrace } = await import('../../src/services/suiteService.js');

const gamp = BUILTIN_SUITE_BLUEPRINTS.find((b) => b.id === 'gamp5-validation');
const slots = gamp.nodes.map((n) => ({
    slotKey: n.slotKey, label: n.label, category: n.category, formatId: n.defaultFormatId,
    upstreamSlots: n.upstreamSlots || [], traceRelation: n.traceRelation
}));

let docs;
let traces;
let clock;
const suiteRow = () => ({
    id: 'suite-1', name: 'Dosing', organizationId: 'org-1', projectId: 'proj-1',
    blueprintSnapshot: { slots, systemBrief: 'Dosing pump' },
    analyses: [...docs].reverse(),
    traces
});

beforeEach(() => {
    jest.clearAllMocks();
    docs = [];
    traces = [];
    clock = 0;
    mockProjectAccess.mockResolvedValue({});
    mockPrisma.$transaction.mockImplementation(async (cb) => cb(mockPrisma));
    mockPrisma.analysisSuite.findUnique.mockImplementation(async () => suiteRow());
    mockPrisma.analysis.findFirst.mockImplementation(async ({ where }) => docs
        .filter((d) => d.rootId === where.rootId)
        .sort((a, b) => b.version - a.version)[0] || null);
    mockPrisma.analysis.create.mockImplementation(async ({ data }) => {
        clock += 1;
        const row = { ...data, createdAt: new Date(clock * 1000) };
        docs.push(row);
        return row;
    });
    mockPrisma.crossDocRequirementTrace.createMany.mockImplementation(async ({ data }) => {
        data.forEach((t) => traces.push({ id: `t${traces.length + 1}`, ...t }));
    });
});

const generate = (slotKey) => generateSuiteNode('user-1', 'suite-1', slotKey);
const generateChain = async () => {
    for (const slot of slots) await generate(slot.slotKey);
};

describe('suite scaffold', () => {
    it('never claims a pass, coverage, evidence or a standard', async () => {
        await generateChain();
        expect(docs).toHaveLength(slots.length);
        for (const doc of docs) {
            expect(doc.resultQuality).toBe('PARTIAL');
            expect(doc.metadata.scaffold).toBe(true);
            const spec = getFormat(doc.resultJson.formatId);
            for (const section of spec.sections) {
                const value = doc.resultJson[section.id];
                if (section.kind === 'traceability-matrix') {
                    for (const row of value) expect(row).toMatchObject({ coverageStatus: 'Pending', verificationId: '' });
                }
                if (section.kind !== 'table') continue;
                for (const row of value) {
                    for (const column of section.columns) {
                        if (/pass|result|observed|evidence|status/i.test(`${column.id} ${column.label}`)) {
                            expect(['', 'Pending', 'Not Run', 'TBD', 'Open']).toContain(row[column.id]);
                        }
                    }
                }
            }
            expect(JSON.stringify(doc.resultJson)).not.toMatch(/FDA 21 CFR|ISO\/IEC\/IEEE 29148|verified cleanly/);
        }
    });

    it('adds a version to the slot when generated again, and downstream reads the newest', async () => {
        await generate('urs');
        await generate('urs');
        const [first, second] = docs;
        expect(second).toMatchObject({ version: 2, rootId: first.rootId, parentId: first.id });
        second.resultJson.userNeeds[0].description = 'Second edition wording';
        await generate('frs');
        expect(JSON.stringify(docs[2].resultJson)).toContain('Second edition wording');
        const suite = await getSuite('user-1', 'suite-1');
        expect(suite.slots.find((s) => s.slotKey === 'urs').analysisId).toBe(second.id);
    });

    it('requires project access as well as organization membership', async () => {
        mockProjectAccess.mockRejectedValue(Object.assign(new Error('Forbidden'), { statusCode: 403 }));
        await expect(getSuite('user-1', 'suite-1')).rejects.toMatchObject({ statusCode: 403 });
        await expect(generate('urs')).rejects.toMatchObject({ statusCode: 403 });
        expect(mockProjectAccess).toHaveBeenNthCalledWith(1, 'proj-1', 'user-1', 'VIEWER');
        expect(mockProjectAccess).toHaveBeenNthCalledWith(2, 'proj-1', 'user-1', 'EDITOR');
    });
});

describe('suspect trace links', () => {
    const linkTwo = async () => {
        await generate('urs');
        await generate('frs');
        expect(traces.length).toBeGreaterThan(0);
    };

    it('stay clean while the upstream is unchanged', async () => {
        await linkTwo();
        expect((await getSuite('user-1', 'suite-1')).suspectCount).toBe(0);
        expect(mockPrisma.crossDocRequirementTrace.updateMany).not.toHaveBeenCalled();
    });

    it('are flagged after an in-place edit, whatever made it', async () => {
        await linkTwo();
        docs[0].resultJson.userNeeds[0].description = 'Edited in the live editor';
        const suite = await getSuite('user-1', 'suite-1');
        expect(suite.suspectCount).toBe(1);
        expect(suite.traces[0].suspectReason).toMatch(/changed/);
        expect(mockPrisma.crossDocRequirementTrace.updateMany).toHaveBeenCalledTimes(1);
    });

    it('are flagged when a newer upstream version drops the requirement', async () => {
        await linkTwo();
        docs.push({ ...docs[0], id: 'urs-v2', version: 2, createdAt: new Date(10_000), resultJson: { ...docs[0].resultJson, userNeeds: [] } });
        const suite = await getSuite('user-1', 'suite-1');
        expect(suite.traces[0].suspectReason).toMatch(/removed/);
    });

    it('accepting a change stores the new fingerprint so it is not raised again', async () => {
        await linkTwo();
        docs[0].resultJson.userNeeds[0].description = 'Edited';
        mockPrisma.crossDocRequirementTrace.findFirst.mockResolvedValue(traces[0]);
        mockPrisma.crossDocRequirementTrace.update.mockImplementation(async ({ data }) => Object.assign(traces[0], data));
        const before = traces[0].upstreamFingerprint;
        await resolveSuiteTrace('user-1', 'suite-1', 't1', { isSuspect: false });
        expect(traces[0].upstreamFingerprint).not.toBe(before);
        expect((await getSuite('user-1', 'suite-1')).suspectCount).toBe(0);
    });
});

describe('suite listing', () => {
    it.each([
        ['everything', {}],
        ['one organization', { organizationId: 'org-1' }],
        ['one project', { projectId: 'proj-1' }]
    ])('only lists suites in projects the reader can see (%s)', async (_name, filter) => {
        mockPrisma.analysisSuite.findMany.mockResolvedValue([]);
        await listSuites('user-1', filter);
        expect(mockPrisma.analysisSuite.findMany.mock.calls[0][0].where).toEqual({ ...filter, project: { visibleTo: 'user-1' } });
    });
});

it('does not let a table row stand in for the requirement with the same ID', async () => {
    const { requirementFingerprints } = await import('../../src/services/suiteTraceService.js');
    const doc = (text) => ({
        formatId: 'urs',
        userNeeds: [{ id: 'URS-1', description: text }],
        acceptanceCriteria: [{ scenarioId: 'URS-1', scenario: 'same either way' }]
    });
    expect(requirementFingerprints(doc('before')).get('URS-1')).not.toBe(requirementFingerprints(doc('after')).get('URS-1'));
});
