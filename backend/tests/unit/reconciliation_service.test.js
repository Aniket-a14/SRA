import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockFindMany = jest.fn();
const mockUpdateMany = jest.fn();
const mockDeleteMany = jest.fn();
const mockAuditDeleteMany = jest.fn().mockResolvedValue({ count: 0 });

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        analysis: {
            findMany: mockFindMany,
            updateMany: mockUpdateMany,
            deleteMany: mockDeleteMany
        },
        // The sweep also prunes expired audit records now.
        auditLog: { deleteMany: mockAuditDeleteMany }
    }
}));

// Account purging is exercised in accountDeletionService's own tests; here it only needs to
// contribute its counts to the combined summary.
const mockPurgeExpiredDeletions = jest.fn().mockResolvedValue({ due: 0, purged: 0 });
jest.unstable_mockModule('../../src/services/auth/accountDeletionService.js', () => ({
    purgeExpiredDeletions: mockPurgeExpiredDeletions
}));

const {
    reconcileStaleInProgress,
    pruneOrphanedDrafts,
    runReconciliation,
    STALE_IN_PROGRESS_THRESHOLD_MS,
    DRAFT_TTL_MS
} = await import('../../src/services/reconciliationService.js');

const staleRow = {
    id: 'a1', userId: 'u1', status: 'IN_PROGRESS', updatedAt: new Date('2026-11-29T00:00:00Z'),
    metadata: { checkpoint: { poOutput: { features: [] } }, promptSettings: { format: 'ieee830' } }
};

describe('reconciliationService', () => {
    beforeEach(() => {
        mockFindMany.mockReset().mockResolvedValue([]);
        mockUpdateMany.mockReset();
        mockDeleteMany.mockReset();
        mockAuditDeleteMany.mockReset();
        mockAuditDeleteMany.mockResolvedValue({ count: 0 });
        mockPurgeExpiredDeletions.mockClear();
    });

    describe('reconcileStaleInProgress', () => {
        it('fails stale rows and preserves their saved work for resume', async () => {
            mockFindMany.mockResolvedValue([staleRow]);
            mockUpdateMany.mockResolvedValue({ count: 1 });

            expect(await reconcileStaleInProgress()).toBe(1);
            const query = mockFindMany.mock.calls[0][0];
            expect(query.where.status).toEqual({ in: ['PENDING', 'IN_PROGRESS'] });
            const deltaMs = Date.now() - query.where.updatedAt.lt.getTime();
            expect(deltaMs).toBeGreaterThanOrEqual(STALE_IN_PROGRESS_THRESHOLD_MS - 1000);
            expect(deltaMs).toBeLessThan(STALE_IN_PROGRESS_THRESHOLD_MS + 5000);
            expect(mockUpdateMany).toHaveBeenCalledWith({
                where: {
                    id: staleRow.id, userId: staleRow.userId, status: staleRow.status,
                    updatedAt: staleRow.updatedAt, metadata: { equals: staleRow.metadata }
                },
                data: expect.objectContaining({
                    status: 'FAILED', resultQuality: 'NONE',
                    metadata: expect.objectContaining({ ...staleRow.metadata, resumable: true, failureReason: expect.stringMatching(/resume/i) })
                })
            });
        });

        it('skips a worker that updated the row after the stale scan', async () => {
            mockFindMany.mockResolvedValue([staleRow]);
            mockUpdateMany.mockResolvedValue({ count: 0 });
            expect(await reconcileStaleInProgress()).toBe(0);
        });

        it('is a no-op when nothing is stale', async () => {
            mockUpdateMany.mockResolvedValue({ count: 0 });
            expect(await reconcileStaleInProgress()).toBe(0);
        });
    });

    describe('pruneOrphanedDrafts', () => {
        it('deletes DRAFT rows older than the 24h TTL', async () => {
            mockDeleteMany.mockResolvedValue({ count: 3 });

            const count = await pruneOrphanedDrafts();

            expect(count).toBe(3);
            const call = mockDeleteMany.mock.calls[0][0];
            expect(call.where.status).toBe('DRAFT');
            const deltaMs = Date.now() - call.where.createdAt.lt.getTime();
            expect(deltaMs).toBeGreaterThanOrEqual(DRAFT_TTL_MS - 1000);
            expect(deltaMs).toBeLessThan(DRAFT_TTL_MS + 5000);
        });
    });

    describe('runReconciliation', () => {
        it('runs both sweeps and reports a combined summary', async () => {
            mockFindMany.mockResolvedValue([staleRow]);
            mockUpdateMany.mockResolvedValue({ count: 1 });
            mockDeleteMany.mockResolvedValue({ count: 4 });

            const summary = await runReconciliation();

            expect(summary).toEqual({
                failedCount: 1,
                prunedCount: 4,
                auditPruned: 0,
                semanticCachePruned: 0,
                deletionsDue: 0,
                accountsPurged: 0
            });
            expect(mockUpdateMany).toHaveBeenCalledTimes(1);
            expect(mockDeleteMany).toHaveBeenCalledTimes(1);
        });
    });
});
