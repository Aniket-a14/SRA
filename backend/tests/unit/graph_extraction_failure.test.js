import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

/**
 * A failed knowledge-graph build used to be swallowed: the worker answered success, the
 * queue's retries never ran, and the person saw an empty graph with no explanation.
 */

const callLLM = jest.fn();
const executeRaw = jest.fn(async () => 1);

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: { $executeRaw: executeRaw }
}));
jest.unstable_mockModule('../../src/agents/BaseAgent.js', () => ({
    BaseAgent: class { callLLM(...args) { return callLLM(...args); } }
}));

const { extractGraph } = await import('../../src/services/knowledge/graphService.js');
const { trackGraphExtraction, readGraphStatus, describeGraphFailure } =
    await import('../../src/services/knowledge/graphStatus.js');

const KEY = { provider: 'OPENAI', apiKey: 'test-value', modelName: 'm' };
/** The patch written by each status update, in order. */
const written = () => executeRaw.mock.calls.map(([, json]) => JSON.parse(json).graphStatus);

let mockAi;

beforeEach(() => {
    callLLM.mockReset();
    executeRaw.mockClear();
    mockAi = process.env.MOCK_AI;
    delete process.env.MOCK_AI;
});

afterEach(() => {
    if (mockAi !== undefined) process.env.MOCK_AI = mockAi;
});

describe('extractGraph', () => {
    it('reports a provider failure instead of swallowing it', async () => {
        callLLM.mockRejectedValue(new Error('provider unavailable'));

        await expect(extractGraph('text', 'p1', {}, KEY, 'a1')).rejects.toThrow('provider unavailable');
    });

    it('treats an unusable answer as a failure', async () => {
        callLLM.mockResolvedValue({ nodes: 'none' });

        await expect(extractGraph('text', 'p1', {}, KEY, 'a1')).rejects.toThrow('unusable');
    });

    it('skips, without failing the job, when there is no key', async () => {
        await expect(extractGraph('text', 'p1', {}, null, 'a1')).resolves.toEqual({ skipped: true });
        expect(callLLM).not.toHaveBeenCalled();
    });
});

describe('trackGraphExtraction', () => {
    it('records success', async () => {
        await trackGraphExtraction('a1', async () => ({ stored: true }));

        expect(written()).toEqual([expect.objectContaining({ analysisId: 'a1', state: 'READY', reason: null })]);
    });

    it('says it is retrying while the queue still has attempts left, and rethrows', async () => {
        const failing = async () => { throw new Error('boom'); };

        await expect(trackGraphExtraction('a1', failing, { finalAttempt: false })).rejects.toThrow('boom');
        await expect(trackGraphExtraction('a1', failing, { finalAttempt: true })).rejects.toThrow('boom');

        expect(written().map((status) => status.state)).toEqual(['RETRYING', 'FAILED']);
    });

    it('reports a skipped build as failed, with what to do about it', async () => {
        await trackGraphExtraction('a1', async () => ({ skipped: true }));

        expect(written()[0]).toMatchObject({ state: 'FAILED', reason: expect.stringContaining('Settings') });
    });

    it('does not turn a successful build into a failure if the status cannot be saved', async () => {
        executeRaw.mockRejectedValueOnce(new Error('database unavailable'));

        await expect(trackGraphExtraction('a1', async () => ({ stored: true }))).resolves.toEqual({ stored: true });
    });
});

describe('readGraphStatus', () => {
    const at = new Date().toISOString();

    it('returns the state for this analysis only', () => {
        const metadata = { graphStatus: { analysisId: 'a1', state: 'FAILED', reason: 'why', at } };

        expect(readGraphStatus(metadata, 'a1')).toEqual({ state: 'FAILED', reason: 'why', at });
        // A new version copies its parent's metadata; the parent's failure is not its own.
        expect(readGraphStatus(metadata, 'a2')).toBeNull();
        expect(readGraphStatus(null, 'a1')).toBeNull();
    });

    it('stops reporting "building" for a job that never came back', () => {
        const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();

        expect(readGraphStatus({ graphStatus: { analysisId: 'a1', state: 'RUNNING', at: old } }, 'a1'))
            .toMatchObject({ state: 'FAILED' });
    });
});

describe('describeGraphFailure', () => {
    it('explains key and limit problems without echoing the provider', () => {
        expect(describeGraphFailure(Object.assign(new Error('x'), { statusCode: 401 }))).toContain('key');
        expect(describeGraphFailure(new Error('429 quota exceeded for org-123'))).toContain('limit');
        expect(describeGraphFailure(new Error('socket hang up'))).not.toContain('socket');
    });
});
