import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockAnalysisFindFirst = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        analysis: { findFirst: mockAnalysisFindFirst }
    }
}));

process.env.BACKEND_URL = process.env.BACKEND_URL || 'https://backend.test';

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    REDACTED_PATHS: []
}));

const { getJobStatus } = await import('../../src/services/queueService.js');

describe('getJobStatus stage reporting', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('surfaces metadata.checkpointStage when present', async () => {
        mockAnalysisFindFirst.mockResolvedValue({
            id: 'a1',
            status: 'IN_PROGRESS',
            resultQuality: null,
            resultJson: null,
            metadata: { checkpointStage: 'developer_features' }
        });

        const status = await getJobStatus('a1', 'u1');
        expect(status.stage).toBe('developer_features');
    });

    it('falls back to status-based stage when checkpointStage is not yet written', async () => {
        mockAnalysisFindFirst.mockResolvedValue({
            id: 'a1',
            status: 'PENDING',
            resultQuality: null,
            resultJson: null,
            metadata: {}
        });
        expect((await getJobStatus('a1', 'u1')).stage).toBe('queued');

        mockAnalysisFindFirst.mockResolvedValue({
            id: 'a2',
            status: 'COMPLETED',
            resultQuality: 'FULL',
            resultJson: {},
            metadata: {}
        });
        expect((await getJobStatus('a2', 'u1')).stage).toBe('completed');
    });
});
