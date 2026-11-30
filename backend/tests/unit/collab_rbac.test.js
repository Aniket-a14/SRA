import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import * as Y from 'yjs';
import {
    hydrateYDocFromResultJson,
    uint8ToBase64,
    COLLAB_LIMITS
} from '../../src/contracts/collab.js';

const mockPublish = jest.fn().mockResolvedValue(1);
const mockRedisDel = jest.fn().mockResolvedValue(1);
const mockRedisSet = jest.fn().mockResolvedValue('OK');
const mockRedisSadd = jest.fn().mockResolvedValue(1);
const mockRedisExpire = jest.fn().mockResolvedValue(1);
const mockRedisSmembers = jest.fn().mockResolvedValue([]);

const mockPrisma = {
    project: { findUnique: jest.fn() },
    projectMember: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn()
    },
    projectInvite: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn()
    },
    analysis: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn()
    },
    analysisCollabDoc: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn()
    },
    collabSyncReceipt: {
        findUnique: jest.fn(),
        create: jest.fn()
    },
    user: { findUnique: jest.fn() },
    auditLog: { create: jest.fn() },
    $queryRaw: jest.fn(),
    $transaction: jest.fn()
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: jest.fn(() => ({
        publish: mockPublish,
        del: mockRedisDel,
        set: mockRedisSet,
        sadd: mockRedisSadd,
        expire: mockRedisExpire,
        smembers: mockRedisSmembers
    }))
}));
jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    REDACTED_PATHS: []
}));

const {
    assertProjectAccess,
    assertAnalysisAccess,
    resolveAnalysisAccess
} = await import('../../src/utils/ownership.js');
const {
    createProjectInvite,
    acceptProjectInvite,
    updateProjectMemberRole,
    removeProjectMember
} = await import('../../src/services/projectMemberService.js');
const { applyCollabSync, getCollabDelta, updateTabPresence } = await import('../../src/services/collabService.js');
const { updateAnalysis, finalizeAnalysis } = await import('../../src/controllers/analysisController.js');

const makeRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (p) => { res.body = p; return res; };
    return res;
};

describe('v4.5 Collaborative RBAC, Invites, and Yjs Sync', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockPrisma.$transaction.mockImplementation((fn) => fn(mockPrisma));
        mockPrisma.projectMember.findMany.mockResolvedValue([]);
    });

    describe('ownership & RBAC resolution', () => {
        it('returns 404 to outsiders and 403 when member role is below minimum', async () => {
            mockPrisma.project.findUnique.mockImplementation(async ({ include }) => {
                const uid = include?.members?.where?.userId;
                return {
                    id: 'proj-1',
                    userId: 'owner-1',
                    members: uid === 'viewer-1' ? [{ id: 'pm-1', role: 'VIEWER' }] : []
                };
            });

            await expect(assertProjectAccess('proj-1', 'outsider-1', 'VIEWER'))
                .rejects.toMatchObject({ statusCode: 404 });

            await expect(assertProjectAccess('proj-1', 'viewer-1', 'EDITOR'))
                .rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

            const ok = await assertProjectAccess('proj-1', 'owner-1', 'OWNER');
            expect(ok.role).toBe('OWNER');
        });

        it('keeps unattached analyses (projectId: null) strictly private', async () => {
            mockPrisma.analysis.findUnique.mockResolvedValue({
                id: 'a-priv',
                userId: 'owner-1',
                projectId: null,
                project: null
            });

            expect(await resolveAnalysisAccess('a-priv', 'outsider-1')).toBeNull();
            await expect(assertAnalysisAccess('a-priv', 'outsider-1', 'VIEWER'))
                .rejects.toMatchObject({ statusCode: 404 });
            expect((await assertAnalysisAccess('a-priv', 'owner-1', 'OWNER')).role).toBe('OWNER');
        });
    });

    describe('project invite lifecycle', () => {
        it('creates fragment-based invite links only for OWNER and avoids storing plaintext token', async () => {
            mockPrisma.project.findUnique.mockResolvedValue({ id: 'proj-1', userId: 'owner-1', members: [] });
            mockPrisma.projectInvite.create.mockImplementation(async ({ data }) => ({
                id: 'inv-1',
                projectId: data.projectId,
                email: data.email,
                role: data.role,
                expiresAt: data.expiresAt,
                createdAt: new Date()
            }));

            const { invite, inviteUrl } = await createProjectInvite('proj-1', 'owner-1', {
                role: 'EDITOR',
                email: ' Alice@Example.com '
            });

            expect(invite.email).toBe('alice@example.com');
            expect(inviteUrl).toContain('/projects/invite#');
            const tokenHash = mockPrisma.projectInvite.create.mock.calls[0][0].data.tokenHash;
            const rawToken = inviteUrl.split('#')[1];
            expect(tokenHash).not.toBe(rawToken);
            expect(tokenHash).toHaveLength(64);
        });

        it('rejects expired (410), wrong-email (403), revoked (404), and claimed-by-other (409) invites', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({ id: 'user-2', email: 'bob@example.com', deletedAt: null });

            mockPrisma.$queryRaw.mockResolvedValueOnce([]);
            await expect(acceptProjectInvite('user-2', 'tok')).rejects.toMatchObject({ statusCode: 404 });

            mockPrisma.$queryRaw.mockResolvedValueOnce([{
                id: 'inv-exp', projectId: 'p1', email: null, role: 'EDITOR',
                expiresAt: new Date(Date.now() - 10000), acceptedAt: null, revokedAt: null
            }]);
            await expect(acceptProjectInvite('user-2', 'tok')).rejects.toMatchObject({ statusCode: 410 });

            mockPrisma.$queryRaw.mockResolvedValueOnce([{
                id: 'inv-email', projectId: 'p1', email: 'alice@example.com', role: 'EDITOR',
                expiresAt: new Date(Date.now() + 60000), acceptedAt: null, revokedAt: null
            }]);
            await expect(acceptProjectInvite('user-2', 'tok')).rejects.toMatchObject({ statusCode: 403 });

            mockPrisma.$queryRaw.mockResolvedValueOnce([{
                id: 'inv-claimed', projectId: 'p1', email: null, role: 'EDITOR',
                expiresAt: new Date(Date.now() + 60000), acceptedAt: new Date(), acceptedById: 'user-other', revokedAt: null
            }]);
            mockPrisma.project.findUnique.mockResolvedValue({ id: 'p1', name: 'App', userId: 'owner-1' });
            await expect(acceptProjectInvite('user-2', 'tok')).rejects.toMatchObject({ statusCode: 409 });
        });

        it('emits role_changed and access_revoked room signals and invalidates member caches', async () => {
            mockPrisma.project.findUnique.mockResolvedValue({ id: 'proj-1', userId: 'owner-1', members: [] });
            mockPrisma.projectMember.findFirst.mockResolvedValue({ id: 'pm-2', userId: 'editor-2', projectId: 'proj-1', role: 'EDITOR' });
            mockPrisma.projectMember.update.mockResolvedValue({ id: 'pm-2', userId: 'editor-2', role: 'VIEWER', user: { id: 'editor-2' } });
            mockPrisma.analysis.findMany.mockResolvedValue([{ id: 'a-1' }]);

            await updateProjectMemberRole('proj-1', 'pm-2', 'owner-1', 'VIEWER');
            expect(mockPublish).toHaveBeenCalledWith(
                'collab:room:a-1',
                expect.stringContaining('"type":"role_changed"')
            );

            await removeProjectMember('proj-1', 'pm-2', 'owner-1');
            expect(mockPublish).toHaveBeenCalledWith(
                'collab:room:a-1',
                expect.stringContaining('"type":"access_revoked"')
            );
        });
    });

    describe('applyCollabSync transactional CRDT merge', () => {
        const epochId = '11111111-1111-4111-8111-111111111111';

        const makeSyncedDocBytes = () => {
            const d = hydrateYDocFromResultJson(
                new Y.Doc(),
                { formatId: 'ieee830', projectTitle: 'Initial Title', systemFeatures: [] },
                'ieee830'
            );
            return { doc: d, bytes: Buffer.from(Y.encodeStateAsUpdate(d)) };
        };

        it('rejects VIEWER (403), finalized (409), stale docEpoch (409), and oversized updates (413)', async () => {
            const oversized = uint8ToBase64(new Uint8Array(COLLAB_LIMITS.MAX_UPDATE_BYTES + 10));
            await expect(applyCollabSync('editor-1', 'a-1', {
                docEpoch: epochId,
                clientRequestId: 'req-0001',
                updateBase64: oversized
            })).rejects.toMatchObject({ statusCode: 413 });

            const smallUpdate = uint8ToBase64(Y.encodeStateAsUpdate(new Y.Doc()));

            mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'a-1', userId: 'owner-1', projectId: 'p-1', status: 'COMPLETED', isFinalized: false, resultJson: {} }]);
            mockPrisma.analysis.findUnique.mockResolvedValueOnce({
                id: 'a-1', userId: 'owner-1', projectId: 'p-1',
                project: { id: 'p-1', userId: 'owner-1', members: [{ id: 'pm', role: 'VIEWER' }] }
            });
            await expect(applyCollabSync('viewer-1', 'a-1', {
                docEpoch: epochId, clientRequestId: 'req-0002', updateBase64: smallUpdate
            })).rejects.toMatchObject({ statusCode: 403 });

            mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'a-1', userId: 'owner-1', projectId: 'p-1', status: 'COMPLETED', isFinalized: true, resultJson: {} }]);
            mockPrisma.analysis.findUnique.mockResolvedValueOnce({
                id: 'a-1', userId: 'owner-1', projectId: 'p-1',
                project: { id: 'p-1', userId: 'owner-1', members: [{ id: 'pm', role: 'EDITOR' }] }
            });
            await expect(applyCollabSync('editor-1', 'a-1', {
                docEpoch: epochId, clientRequestId: 'req-0003', updateBase64: smallUpdate
            })).rejects.toMatchObject({ statusCode: 409, code: 'ANALYSIS_FINALIZED' });

            mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'a-1', userId: 'owner-1', projectId: 'p-1', status: 'COMPLETED', isFinalized: false, resultJson: {} }]);
            mockPrisma.analysis.findUnique.mockResolvedValueOnce({
                id: 'a-1', userId: 'owner-1', projectId: 'p-1',
                project: { id: 'p-1', userId: 'owner-1', members: [{ id: 'pm', role: 'EDITOR' }] }
            });
            mockPrisma.analysisCollabDoc.findUnique.mockResolvedValueOnce({
                id: 'cd-1', docEpoch: '22222222-2222-4222-8222-222222222222', contentRevision: 4
            });
            await expect(applyCollabSync('editor-1', 'a-1', {
                docEpoch: epochId, clientRequestId: 'req-0004', updateBase64: smallUpdate
            })).rejects.toMatchObject({ statusCode: 409, code: 'EPOCH_MISMATCH' });
        });

        it('applies CRDT edits, bumps contentRevision, projects resultJson, and publishes revision_hint', async () => {
            const { doc, bytes } = makeSyncedDocBytes();
            const clientDoc = new Y.Doc();
            Y.applyUpdate(clientDoc, bytes);
            const metaMap = clientDoc.getMap('meta');
            const titleText = metaMap.get('projectTitle');
            titleText.delete(0, 'Initial'.length);
            titleText.insert(0, 'Collaborative');
            const deltaBase64 = uint8ToBase64(Y.encodeStateAsUpdate(clientDoc, Y.encodeStateVector(doc)));

            mockPrisma.$queryRaw.mockResolvedValueOnce([{
                id: 'a-1',
                userId: 'owner-1',
                projectId: 'p-1',
                status: 'COMPLETED',
                isFinalized: false,
                resultJson: { formatId: 'ieee830', projectTitle: 'Initial Title', systemFeatures: [] }
            }]);
            mockPrisma.analysis.findUnique.mockResolvedValueOnce({
                id: 'a-1', userId: 'owner-1', projectId: 'p-1',
                project: { id: 'p-1', userId: 'owner-1', members: [{ id: 'pm', role: 'EDITOR' }] }
            });
            mockPrisma.analysisCollabDoc.findUnique.mockResolvedValueOnce({
                id: 'cd-1',
                docEpoch: epochId,
                contentRevision: 2,
                lastSyncedReqId: 'prev-req',
                yjsState: bytes
            });
            mockPrisma.analysisCollabDoc.update.mockResolvedValue({});
            mockPrisma.analysis.update.mockResolvedValue({});

            const result = await applyCollabSync('editor-1', 'a-1', {
                docEpoch: epochId,
                clientRequestId: 'req-edit-1',
                updateBase64: deltaBase64
            });

            expect(result.duplicate).toBe(false);
            expect(result.contentRevision).toBe(3);
            expect(mockPrisma.analysis.update).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({
                    resultJson: expect.objectContaining({ projectTitle: 'Collaborative Title' })
                })
            }));
            expect(mockPublish).toHaveBeenCalledWith(
                'collab:room:a-1',
                expect.stringContaining('"contentRevision":3')
            );
        });

        it('returns duplicate receipt on replayed older clientRequestId without advancing contentRevision', async () => {
            const { bytes } = makeSyncedDocBytes();
            mockPrisma.$queryRaw.mockResolvedValueOnce([{
                id: 'a-1',
                userId: 'owner-1',
                projectId: 'p-1',
                status: 'COMPLETED',
                isFinalized: false,
                resultJson: { formatId: 'ieee830', projectTitle: 'Collaborative Title', systemFeatures: [] }
            }]);
            mockPrisma.analysis.findUnique.mockResolvedValueOnce({
                id: 'a-1', userId: 'owner-1', projectId: 'p-1',
                project: { id: 'p-1', userId: 'owner-1', members: [{ id: 'pm', role: 'EDITOR' }] }
            });
            mockPrisma.analysisCollabDoc.findUnique.mockResolvedValueOnce({
                id: 'cd-1',
                docEpoch: epochId,
                contentRevision: 5,
                lastSyncedReqId: 'req-newer',
                yjsState: bytes
            });
            mockPrisma.collabSyncReceipt.findUnique.mockResolvedValueOnce({
                docEpoch: epochId,
                contentRevision: 3
            });

            const res = await applyCollabSync('editor-1', 'a-1', {
                docEpoch: epochId,
                clientRequestId: 'req-older-retry',
                updateBase64: uint8ToBase64(new Uint8Array([0, 0]))
            });

            expect(res.duplicate).toBe(true);
            expect(res.contentRevision).toBe(3);
            expect(mockPrisma.analysisCollabDoc.update).not.toHaveBeenCalled();
            expect(mockPublish).not.toHaveBeenCalled();
        });

        it('returns updateBase64 from getCollabDelta and filters VIEWER cursor fields in updateTabPresence', async () => {
            const { doc, bytes } = makeSyncedDocBytes();
            mockPrisma.analysis.findUnique.mockResolvedValue({
                id: 'a-1', userId: 'owner-1', projectId: 'p-1', status: 'COMPLETED', isFinalized: false,
                project: { id: 'p-1', userId: 'owner-1', members: [{ id: 'pm', role: 'VIEWER' }] }
            });
            mockPrisma.analysisCollabDoc.findUnique.mockResolvedValueOnce({
                id: 'cd-1', docEpoch: epochId, contentRevision: 2, yjsState: bytes
            });

            const delta = await getCollabDelta('viewer-1', 'a-1', {
                stateVectorBase64: uint8ToBase64(Y.encodeStateVector(doc))
            });
            expect(typeof delta.updateBase64).toBe('string');

            mockPrisma.user.findUnique.mockResolvedValueOnce({ id: 'viewer-1', name: 'Read Only' });
            await updateTabPresence('viewer-1', 'a-1', {
                tabId: 'tab-1',
                activeSectionId: 'intro',
                fieldPath: 'srs:intro',
                status: 'editing'
            });
            expect(mockRedisSet).toHaveBeenCalledWith(
                'collab:presence:a-1:viewer-1:tab-1',
                expect.stringContaining('"fieldPath":null'),
                'EX',
                COLLAB_LIMITS.PRESENCE_TTL_SEC
            );
        });
    });

    describe('controller RBAC & revision fencing on update/finalize', () => {
        it('forbids EDITOR from finalizing and returns 409 REVISION_CONFLICT on stale expectedContentRevision inside TX', async () => {
            const next = jest.fn();
            mockPrisma.analysis.findUnique.mockResolvedValueOnce({
                id: 'a-1', userId: 'owner-1', projectId: 'p-1', isFinalized: false,
                project: { id: 'p-1', userId: 'owner-1', members: [{ id: 'pm', role: 'EDITOR' }] }
            });

            await finalizeAnalysis({
                params: { id: 'a-1' },
                user: { userId: 'editor-1' },
                body: { expectedContentRevision: 1 }
            }, makeRes(), next);
            expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });

            next.mockClear();
            mockPrisma.analysis.findUnique.mockResolvedValueOnce({
                id: 'a-1', userId: 'owner-1', projectId: 'p-1', isFinalized: false, inputText: 'spec',
                resultJson: {},
                project: { id: 'p-1', userId: 'owner-1', members: [] }
            });
            mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 'a-1', isFinalized: false }]);
            mockPrisma.analysisCollabDoc.findUnique.mockResolvedValueOnce({ contentRevision: 5 });

            await updateAnalysis({
                params: { id: 'a-1' },
                user: { userId: 'owner-1' },
                body: { inPlace: true, expectedContentRevision: 3, projectTitle: 'Stale' }
            }, makeRes(), next);
            expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409, code: 'REVISION_CONFLICT' });
        });

        it('preserves docEpoch and skips epoch_reset on metadata-only in-place updates (CLI sra push)', async () => {
            mockPrisma.analysis.findUnique.mockResolvedValueOnce({
                id: 'a-1',
                userId: 'owner-1',
                projectId: 'p-1',
                version: 1,
                isFinalized: false,
                metadata: {},
                resultJson: { formatId: 'ieee830', projectTitle: 'Live Spec' },
                project: { id: 'p-1', userId: 'owner-1', members: [] }
            });
            mockPrisma.analysis.update.mockResolvedValueOnce({
                id: 'a-1',
                version: 1,
                metadata: { cliTraceability: { summary: { verified: 2 } } },
                resultJson: { formatId: 'ieee830', projectTitle: 'Live Spec' }
            });

            const res = makeRes();
            const next = jest.fn();
            await updateAnalysis({
                params: { id: 'a-1' },
                user: { userId: 'owner-1' },
                body: { inPlace: true, skipAlignment: true, metadata: { cliTraceability: { summary: { verified: 2 } } } }
            }, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(mockPrisma.analysisCollabDoc.update).not.toHaveBeenCalled();
            expect(mockPublish).not.toHaveBeenCalled();
            expect(res.body.data.docEpoch).toBeUndefined();
        });
    });
});
