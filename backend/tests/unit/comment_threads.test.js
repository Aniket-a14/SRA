import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockPublish = jest.fn().mockResolvedValue(1);
const mockRedisSmembers = jest.fn().mockResolvedValue([]);

const mockPrisma = {
    project: { findUnique: jest.fn() },
    projectMember: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    analysis: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    analysisCollabDoc: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    collabSyncReceipt: { findUnique: jest.fn(), create: jest.fn() },
    analysisComment: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn()
    },
    user: { findUnique: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: jest.fn(() => ({
        publish: mockPublish,
        smembers: mockRedisSmembers
    }))
}));
jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    REDACTED_PATHS: []
}));

const {
    listAnalysisComments,
    createAnalysisComment,
    updateAnalysisComment,
    deleteAnalysisComment
} = await import('../../src/services/commentService.js');
const { resetCollabEpochTx } = await import('../../src/services/collabService.js');

function mockAccessFor(role, { isFinalized = false } = {}) {
    mockPrisma.analysis.findUnique.mockResolvedValue({
        id: 'a-1',
        userId: 'owner-1',
        projectId: 'proj-1',
        isFinalized,
        status: 'COMPLETED',
        formatId: 'ieee830',
        project: role
            ? {
                id: 'proj-1',
                userId: 'owner-1',
                name: 'SRA Spec',
                members: role === 'OWNER' ? [] : [{ id: 'mem-1', role }]
            }
            : null
    });
    if (!role) {
        mockPrisma.project.findUnique.mockResolvedValue({
            id: 'proj-1',
            userId: 'owner-1',
            members: []
        });
    }
}

describe('Persisted Review Comment Threads (commentService + epoch orphan hook)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('lets VIEWER read threads but rejects create, update, and delete with 403, and hides resource from outsiders with 404', async () => {
        mockAccessFor('VIEWER');
        mockPrisma.analysisComment.findMany.mockResolvedValue([
            {
                id: 'c-1',
                analysisId: 'a-1',
                parentId: null,
                sectionId: 'introduction',
                fieldPath: null,
                anchorQuote: 'latency <= 200ms',
                anchorStartRel: 'relStart',
                anchorEndRel: 'relEnd',
                anchorEpoch: 'epoch-1',
                body: 'Clarify p99 vs p95 target.',
                status: 'OPEN',
                authorId: 'editor-1',
                authorName: 'Alice',
                resolvedById: null,
                resolvedAt: null,
                createdAt: new Date('2026-11-30T10:00:00Z'),
                updatedAt: new Date('2026-11-30T10:00:00Z'),
                author: { id: 'editor-1', name: 'Alice', email: 'alice@example.com' },
                resolvedBy: null,
                replies: []
            }
        ]);

        const listed = await listAnalysisComments('viewer-1', 'a-1', { status: 'ALL' });
        expect(listed).toHaveLength(1);
        expect(listed[0].authorName).toBe('Alice');

        await expect(
            createAnalysisComment('viewer-1', 'a-1', { sectionId: 'introduction', body: 'Should fail' })
        ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

        mockPrisma.analysisComment.findUnique.mockResolvedValue({
            id: 'c-1',
            analysisId: 'a-1',
            authorId: 'editor-1',
            sectionId: 'introduction',
            status: 'OPEN'
        });

        await expect(
            updateAnalysisComment('viewer-1', 'a-1', 'c-1', { status: 'RESOLVED' })
        ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

        await expect(
            deleteAnalysisComment('viewer-1', 'a-1', 'c-1')
        ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

        mockAccessFor(null);
        await expect(listAnalysisComments('outsider-1', 'a-1')).rejects.toMatchObject({ statusCode: 404 });
    });

    it('rejects mutations with 409 when analysis is finalized', async () => {
        mockAccessFor('OWNER', { isFinalized: true });

        await expect(
            createAnalysisComment('owner-1', 'a-1', { sectionId: 'introduction', body: 'Post on finalized' })
        ).rejects.toMatchObject({ statusCode: 409, code: 'ANALYSIS_FINALIZED' });

        mockPrisma.analysisComment.findUnique.mockResolvedValue({
            id: 'c-1',
            analysisId: 'a-1',
            authorId: 'owner-1',
            sectionId: 'introduction',
            status: 'OPEN'
        });

        await expect(
            updateAnalysisComment('owner-1', 'a-1', 'c-1', { status: 'RESOLVED' })
        ).rejects.toMatchObject({ statusCode: 409, code: 'ANALYSIS_FINALIZED' });

        await expect(
            deleteAnalysisComment('owner-1', 'a-1', 'c-1')
        ).rejects.toMatchObject({ statusCode: 409, code: 'ANALYSIS_FINALIZED' });
    });

    it('creates threads, enforces 1-level replies, and publishes comments_changed room events', async () => {
        mockAccessFor('EDITOR');
        mockPrisma.user.findUnique.mockResolvedValue({ name: 'Bob', email: 'bob@example.com' });
        mockPrisma.analysisComment.create.mockImplementation(async ({ data }) => ({
            id: 'c-new',
            ...data,
            resolvedById: null,
            resolvedAt: null,
            createdAt: new Date('2026-11-30T11:00:00Z'),
            updatedAt: new Date('2026-11-30T11:00:00Z'),
            author: { id: 'editor-1', name: 'Bob', email: 'bob@example.com' },
            resolvedBy: null,
            replies: []
        }));

        const root = await createAnalysisComment('editor-1', 'a-1', {
            sectionId: 'systemFeatures',
            anchorQuote: 'offline queue',
            anchorStartRel: 'AQID',
            anchorEndRel: 'BAUG',
            anchorEpoch: 'epoch-1',
            body: '  Confirm retry cap  '
        });

        expect(root.body).toBe('Confirm retry cap');
        expect(root.sectionId).toBe('systemFeatures');
        expect(mockPublish).toHaveBeenCalledWith(
            'collab:room:a-1',
            expect.stringContaining('"type":"comments_changed"')
        );

        // Nested reply under a reply must fail with 400
        mockPrisma.analysisComment.findUnique.mockResolvedValue({
            id: 'reply-1',
            analysisId: 'a-1',
            parentId: 'c-new',
            sectionId: 'systemFeatures',
            fieldPath: null
        });

        await expect(
            createAnalysisComment('editor-1', 'a-1', {
                sectionId: 'systemFeatures',
                parentId: 'reply-1',
                body: 'Too deep'
            })
        ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('restricts body edits to author only while allowing author or OWNER to resolve and delete', async () => {
        mockPrisma.analysisComment.findUnique.mockResolvedValue({
            id: 'c-1',
            analysisId: 'a-1',
            authorId: 'editor-author',
            sectionId: 'introduction',
            status: 'OPEN'
        });

        // Project OWNER cannot rewrite another author's comment body
        mockAccessFor('OWNER');
        await expect(
            updateAnalysisComment('owner-1', 'a-1', 'c-1', { body: 'Edited by owner' })
        ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

        // Non-author EDITOR cannot resolve or delete someone else's thread
        mockAccessFor('EDITOR');
        await expect(
            updateAnalysisComment('other-editor', 'a-1', 'c-1', { status: 'RESOLVED' })
        ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
        await expect(
            deleteAnalysisComment('other-editor', 'a-1', 'c-1')
        ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

        // Project OWNER CAN resolve and delete
        mockAccessFor('OWNER');
        mockPrisma.analysisComment.update.mockResolvedValue({
            id: 'c-1',
            analysisId: 'a-1',
            parentId: null,
            sectionId: 'introduction',
            fieldPath: null,
            anchorQuote: null,
            anchorStartRel: null,
            anchorEndRel: null,
            anchorEpoch: null,
            body: 'Original comment',
            status: 'RESOLVED',
            authorId: 'editor-author',
            authorName: 'Alice',
            resolvedById: 'owner-1',
            resolvedAt: new Date('2026-11-30T12:00:00Z'),
            createdAt: new Date('2026-11-30T10:00:00Z'),
            updatedAt: new Date('2026-11-30T12:00:00Z'),
            author: { id: 'editor-author', name: 'Alice', email: 'alice@example.com' },
            resolvedBy: { id: 'owner-1', name: 'Aniket', email: 'aniket@example.com' },
            replies: []
        });

        const resolved = await updateAnalysisComment('owner-1', 'a-1', 'c-1', { status: 'RESOLVED' });
        expect(resolved.status).toBe('RESOLVED');
        expect(resolved.resolvedByName).toBe('Aniket');

        mockPrisma.analysisComment.delete.mockResolvedValue({ id: 'c-1' });
        const deleted = await deleteAnalysisComment('owner-1', 'a-1', 'c-1');
        expect(deleted).toEqual({ deleted: true, id: 'c-1' });
    });

    it('marks anchored OPEN comments ORPHANED when resetCollabEpochTx advances the epoch', async () => {
        const tx = {
            analysisCollabDoc: {
                findUnique: jest.fn().mockResolvedValue({ id: 'doc-1', contentRevision: 1 }),
                update: jest.fn(async ({ data }) => ({ id: 'doc-1', ...data })),
                create: jest.fn()
            },
            analysisComment: {
                updateMany: jest.fn().mockResolvedValue({ count: 2 })
            }
        };

        const result = await resetCollabEpochTx(
            tx,
            'a-1',
            { projectTitle: 'Spec', formatId: 'ieee830' },
            'owner-1'
        );

        expect(result.docEpoch).toBeTruthy();
        expect(tx.analysisComment.updateMany).toHaveBeenCalledWith({
            where: {
                analysisId: 'a-1',
                status: 'OPEN',
                anchorStartRel: { not: null },
                anchorEpoch: { not: result.docEpoch }
            },
            data: { status: 'ORPHANED' }
        });
    });

    it('marks a newly posted anchored comment ORPHANED when client anchorEpoch lags behind docEpoch', async () => {
        mockAccessFor('EDITOR');
        mockPrisma.user.findUnique.mockResolvedValue({ name: 'Bob', email: 'bob@example.com' });
        mockPrisma.analysisCollabDoc.findUnique.mockResolvedValue({ docEpoch: 'epoch-2' });
        mockPrisma.analysisComment.create.mockImplementation(async ({ data }) => ({
            id: 'c-stale',
            ...data,
            resolvedById: null,
            resolvedAt: null,
            createdAt: new Date('2026-11-30T11:00:00Z'),
            updatedAt: new Date('2026-11-30T11:00:00Z'),
            author: { id: 'editor-1', name: 'Bob', email: 'bob@example.com' },
            resolvedBy: null,
            replies: []
        }));

        const comment = await createAnalysisComment('editor-1', 'a-1', {
            sectionId: 'introduction',
            anchorStartRel: 'AQID',
            anchorEndRel: 'BAUG',
            anchorEpoch: 'epoch-1',
            body: 'Comment from stale tab'
        });

        expect(comment.status).toBe('ORPHANED');
    });
});
