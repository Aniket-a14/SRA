import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { Prisma } from '../../src/generated/prisma/index.js';

const mockQueryRaw = jest.fn();
const mockUpdateMany = jest.fn();
const mockDeleteMany = jest.fn();
const mockAuditDeleteMany = jest.fn().mockResolvedValue({ count: 0 });
const mockAllowanceDeleteMany = jest.fn().mockResolvedValue({ count: 0 });
const mockWarn = jest.fn();

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: mockWarn, error: jest.fn(), debug: jest.fn() },
    REDACTED_PATHS: []
}));

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $queryRaw: mockQueryRaw,
        analysis: {
            updateMany: mockUpdateMany,
            deleteMany: mockDeleteMany
        },
        // The sweep also prunes expired audit records now.
        auditLog: { deleteMany: mockAuditDeleteMany },
        // ...and the daily-allowance ledger.
        analysisAllowanceUse: { deleteMany: mockAllowanceDeleteMany }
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
    stateVersion: 7,
    metadata: { checkpoint: { poOutput: { features: [] } }, promptSettings: { format: 'ieee830' } }
};

describe('reconciliationService', () => {
    beforeEach(() => {
        mockQueryRaw.mockReset().mockResolvedValue([]);
        mockUpdateMany.mockReset();
        mockDeleteMany.mockReset();
        mockAuditDeleteMany.mockReset();
        mockAuditDeleteMany.mockResolvedValue({ count: 0 });
        mockPurgeExpiredDeletions.mockClear();
    });

    describe('reconcileStaleInProgress', () => {
        it('fails stale rows and preserves their saved work for resume', async () => {
            mockQueryRaw.mockResolvedValue([staleRow]);
            mockUpdateMany.mockResolvedValue({ count: 1 });

            expect(await reconcileStaleInProgress()).toBe(1);
            const { text, values: [staleBefore] } = Prisma.sql(...mockQueryRaw.mock.calls[0]);
            expect(text).toContain('a."status" IN (\'PENDING\', \'IN_PROGRESS\')');
            const deltaMs = Date.now() - staleBefore.getTime();
            expect(deltaMs).toBeGreaterThanOrEqual(STALE_IN_PROGRESS_THRESHOLD_MS - 1000);
            expect(deltaMs).toBeLessThan(STALE_IN_PROGRESS_THRESHOLD_MS + 5000);
            expect(mockUpdateMany).toHaveBeenCalledWith({
                where: {
                    id: staleRow.id, userId: staleRow.userId, status: staleRow.status,
                    stateVersion: staleRow.stateVersion
                },
                data: expect.objectContaining({
                    status: 'FAILED', resultQuality: 'NONE',
                    metadata: expect.objectContaining({ ...staleRow.metadata, resumable: true, failureReason: expect.stringMatching(/resume/i) })
                })
            });
        });

        it('skips a worker that updated the row after the stale scan', async () => {
            mockQueryRaw.mockResolvedValue([staleRow]);
            mockUpdateMany.mockResolvedValue({ count: 0 });
            expect(await reconcileStaleInProgress()).toBe(0);
        });

        it('is a no-op when nothing is stale', async () => {
            mockUpdateMany.mockResolvedValue({ count: 0 });
            expect(await reconcileStaleInProgress()).toBe(0);
        });

        it('excludes worker-owned jobs, including expired claims, before limiting the sweep', async () => {
            mockQueryRaw.mockImplementationOnce(async (parts, ...values) => {
                const { text: sql } = Prisma.sql(parts, ...values);
                expect(sql).toMatch(/LEFT JOIN\s+LATERAL[\s\S]*workerDispatchId[\s\S]*status" NOT IN \('PENDING', 'FAILED', 'CLAIMED', 'DEAD'\)[\s\S]*LIMIT 100/);
                return [{ ...staleRow, id: 'abandoned-after-100-protected' }];
            });
            mockUpdateMany.mockResolvedValue({ count: 1 });
            await expect(reconcileStaleInProgress()).resolves.toBe(1);
            expect(mockUpdateMany).toHaveBeenCalledTimes(1);
            expect(mockUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
                where: expect.objectContaining({ id: 'abandoned-after-100-protected' })
            }));
        });

        it('defers failure when PostgreSQL cannot verify which analyses have a job', async () => {
            mockQueryRaw.mockRejectedValueOnce(new Error('worker job lookup failed'));
            await expect(reconcileStaleInProgress()).resolves.toBe(0);
            expect(mockWarn).toHaveBeenCalledWith(expect.objectContaining({ error: 'worker job lookup failed' }));
            expect(mockUpdateMany).not.toHaveBeenCalled();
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
            mockQueryRaw.mockResolvedValue([staleRow]);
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

        it('prunes allowance ledger rows older than two days', async () => {
            mockDeleteMany.mockResolvedValue({ count: 0 });
            mockUpdateMany.mockResolvedValue({ count: 0 });
            mockAllowanceDeleteMany.mockResolvedValue({ count: 2 });
            await runReconciliation();
            expect(mockAllowanceDeleteMany).toHaveBeenCalledTimes(1);
            const cutoff = mockAllowanceDeleteMany.mock.calls[0][0].where.createdAt.lt.getTime();
            expect(Date.now() - cutoff).toBeGreaterThan(2 * 24 * 3600 * 1000 - 5000);
            expect(Date.now() - cutoff).toBeLessThan(2 * 24 * 3600 * 1000 + 5000);
        });
    });
});
