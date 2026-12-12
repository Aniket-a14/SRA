import { jest, describe, test, expect, beforeEach } from '@jest/globals';

// Two bugs found while checking the CLI against a live backend:
//  1. A failed analysis printed only "Analysis failed." and never said why, although the
//     platform records the reason on the analysis.
//  2. A failing MCP tool call answered "Request failed with status code 400", which tells an
//     assistant nothing about what to change.

const get = jest.fn();
const post = jest.fn();

// The real describeError, so the test sees the sentence an assistant would see.
const { describeError: realDescribeError } = await import('../src/api/api-client.js');

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api: { get, post, put: jest.fn(), delete: jest.fn(), stream: jest.fn() },
    describeError: realDescribeError,
    statusOf: (e) => e?.response?.status ?? null,
    DEFAULT_BACKEND_URL: 'https://example.invalid'
}));

const logged = { error: [], warn: [], info: [], json: [] };
const mockFollowAnalysis = jest.fn();
const mockSync = jest.fn();

const { logger } = await import('../src/utils/logger.js');
logger.error = (message, details) => logged.error.push([message, details]);
logger.warn = (message) => logged.warn.push(message);
logger.info = (message) => logged.info.push(message);
logger.raw = () => {};
logger.table = () => {};
logger.startSpinner = () => {};
logger.updateSpinner = () => {};
logger.stopSpinner = () => {};
logger.setJsonMode = (flag) => { logger._json = Boolean(flag); };
logger.json = (data) => logged.json.push(data);

const { fetchFailureReason, reportFailure } = await import('../src/lib/progress.js');
const { buildCliMcpHandlers } = await import('../src/commands/mcp.js');
const { configManager } = await import('../src/config/config-manager.js');

jest.unstable_mockModule('../src/lib/progress.js', () => ({
    fetchFailureReason,
    reportFailure,
    followAnalysis: mockFollowAnalysis,
    describeStage: (e) => e?.message || 'stage'
}));

jest.unstable_mockModule('../src/commands/sync.js', () => ({
    sync: mockSync
}));

const { status } = await import('../src/commands/status.js');

const httpError = (statusCode, data) => Object.assign(new Error(`Request failed with status code ${statusCode}`), {
    response: { status: statusCode, data }
});

beforeEach(() => {
    get.mockReset();
    post.mockReset();
    mockFollowAnalysis.mockReset();
    mockSync.mockReset();
    logged.error.length = 0;
    logged.warn.length = 0;
    logged.info.length = 0;
    logged.json.length = 0;
    logger._json = false;
    process.exitCode = 0;
});

describe('the reason an analysis failed', () => {
    test('prefers the plain-language reason the platform stored', async () => {
        get.mockResolvedValue({ data: { metadata: { userFriendlyError: 'Your Gemini key was rejected.', failureReason: 'raw text' } } });
        await expect(fetchFailureReason('a1')).resolves.toBe('Your Gemini key was rejected.');
        expect(get).toHaveBeenCalledWith('/api/analyze/a1?mode=sync');
    });

    test('falls back to failureReason when there is no friendly text', async () => {
        get.mockResolvedValue({ data: { metadata: { failureReason: 'The provider timed out.' } } });
        await expect(fetchFailureReason('a1')).resolves.toBe('The provider timed out.');
    });

    test.each([
        ['no metadata', { data: {} }],
        ['a blank reason', { data: { metadata: { userFriendlyError: '   ' } } }],
        ['a non-text reason', { data: { metadata: { userFriendlyError: { code: 1 } } } }]
    ])('is null for %s', async (_name, reply) => {
        get.mockResolvedValue(reply);
        await expect(fetchFailureReason('a1')).resolves.toBeNull();
    });

    test('is null, not a crash, when the platform cannot be reached', async () => {
        get.mockRejectedValue(new Error('ECONNREFUSED'));
        await expect(fetchFailureReason('a1')).resolves.toBeNull();
    });

    test('reportFailure prints the reason as an error line, and nothing when there is none', async () => {
        get.mockResolvedValueOnce({ data: { metadata: { userFriendlyError: 'Out of quota for this model.' } } });
        await reportFailure('a1');
        expect(logged.error).toEqual([['Why it stopped', 'Out of quota for this model.']]);

        logged.error.length = 0;
        get.mockResolvedValueOnce({ data: { metadata: {} } });
        await reportFailure('a1');
        expect(logged.error).toEqual([]);
    });

    test('`sra status` shows why a failed analysis stopped', async () => {
        jest.spyOn(configManager, 'load').mockResolvedValue({ analysisId: 'a1' });
        get.mockResolvedValue({
            data: {
                id: 'a1', status: 'FAILED', version: 1, title: 'Analysis failed', updatedAt: null,
                metadata: { userFriendlyError: 'No AI key is set up. Add one in Settings.' }
            }
        });
        await status({});
        expect(logged.error).toContainEqual(['Why it stopped', 'No AI key is set up. Add one in Settings.']);
        expect(logged.warn.some((line) => /sra resume/.test(line))).toBe(true);
    });

    test('`sra status --json` emits failureReason in JSON without polluting stderr', async () => {
        jest.spyOn(configManager, 'load').mockResolvedValue({ analysisId: 'a1' });
        get.mockResolvedValue({
            data: {
                id: 'a1', status: 'FAILED', version: 1, title: 'Analysis failed', updatedAt: null,
                metadata: { userFriendlyError: 'Out of quota.' }
            }
        });
        await status({ json: true });
        expect(logged.error).toEqual([]);
        expect(logged.json).toHaveLength(1);
        expect(logged.json[0].failureReason).toBe('Out of quota.');
    });

    test('`sra status --watch` prints the failure reason and resume hint when a running analysis fails', async () => {
        jest.spyOn(configManager, 'load').mockResolvedValue({ analysisId: 'a1' });
        get
            .mockResolvedValueOnce({ data: { id: 'a1', status: 'IN_PROGRESS', version: 1, title: 'Running', metadata: {} } })
            .mockResolvedValueOnce({ data: { id: 'a1', status: 'FAILED', version: 1, title: 'Failed', metadata: { userFriendlyError: 'Model timed out.' } } });
        mockFollowAnalysis.mockResolvedValue({ status: 'FAILED', resultQuality: null });

        await status({ watch: true });
        expect(process.exitCode).toBe(1);
        expect(logged.error).toContainEqual(['Why it stopped', 'Model timed out.']);
        expect(logged.info.some((line) => /sra resume/.test(line))).toBe(true);
    });

    test('`sra status --watch --json` refreshes the terminal summary when the run finishes', async () => {
        jest.spyOn(configManager, 'load').mockResolvedValue({ analysisId: 'a1' });
        get
            .mockResolvedValueOnce({ data: { id: 'a1', status: 'IN_PROGRESS', version: 1, title: 'Running', metadata: {} } })
            .mockResolvedValueOnce({
                data: {
                    id: 'a1', status: 'FAILED', version: 1, title: 'Failed', updatedAt: null,
                    metadata: { userFriendlyError: 'Provider rejected the key.' }
                }
            });
        mockFollowAnalysis.mockResolvedValue({ status: 'FAILED', resultQuality: null });

        await status({ watch: true, json: true });
        expect(process.exitCode).toBe(1);
        expect(logged.error).toEqual([]);
        expect(logged.json).toHaveLength(1);
        expect(logged.json[0]).toMatchObject({
            status: 'FAILED',
            failureReason: 'Provider rejected the key.'
        });
    });

    test('`sra status --watch --json` reports TIMEOUT when the watch gives up while the run is still going', async () => {
        jest.spyOn(configManager, 'load').mockResolvedValue({ analysisId: 'a1' });
        get
            .mockResolvedValueOnce({ data: { id: 'a1', status: 'IN_PROGRESS', version: 1, title: 'Running', metadata: {} } })
            .mockResolvedValueOnce({ data: { id: 'a1', status: 'IN_PROGRESS', version: 1, title: 'Running', metadata: {} } });
        mockFollowAnalysis.mockResolvedValue({ status: 'TIMEOUT' });

        await status({ watch: true, json: true });
        expect(process.exitCode).toBe(1);
        expect(logged.json).toHaveLength(1);
        expect(logged.json[0]).toMatchObject({ analysisId: 'a1', status: 'TIMEOUT', failureReason: null });
    });

    // Eval: the status a script reads after `--watch --json`, for each way a watch can end
    // and each state the platform reports on the refresh.
    test.each([
        ['TIMEOUT', 'IN_PROGRESS', 'TIMEOUT'],
        ['TIMEOUT', 'PENDING', 'TIMEOUT'],
        ['TIMEOUT', 'COMPLETED', 'COMPLETED'],
        ['TIMEOUT', 'FAILED', 'FAILED'],
        ['COMPLETED', 'COMPLETED', 'COMPLETED'],
        ['FAILED', 'FAILED', 'FAILED']
    ])('eval: watch ended %s, platform says %s, JSON says %s', async (ended, platform, expected) => {
        jest.spyOn(configManager, 'load').mockResolvedValue({ analysisId: 'a1' });
        get
            .mockResolvedValueOnce({ data: { id: 'a1', status: 'IN_PROGRESS', version: 1, title: 'Running', metadata: {} } })
            .mockResolvedValueOnce({ data: { id: 'a1', status: platform, version: 1, title: 'Run', resultQuality: platform === 'COMPLETED' ? 'FULL' : null, metadata: {} } })
            .mockResolvedValue({ data: { metadata: {} } });
        mockFollowAnalysis.mockResolvedValue({ status: ended, resultQuality: ended === 'COMPLETED' ? 'FULL' : undefined });

        await status({ watch: true, json: true });
        const summaries = logged.json.filter((entry) => entry && entry.analysisId === 'a1');
        expect(summaries.at(-1).status).toBe(expected);
    });

    test('`sra status` stays quiet about reasons for an analysis that did not fail', async () => {
        jest.spyOn(configManager, 'load').mockResolvedValue({ analysisId: 'a1' });
        get.mockResolvedValue({
            data: { id: 'a1', status: 'COMPLETED', version: 1, title: 'Done', metadata: { failureReason: 'stale text from an earlier run' } }
        });
        await status({});
        expect(logged.error).toEqual([]);
    });
});

describe('MCP tool errors over stdio', () => {
    test('a rejected request carries the platform sentence, not the status code', async () => {
        get.mockRejectedValue(httpError(400, { success: false, message: 'Invalid analysis id' }));
        const handlers = buildCliMcpHandlers();
        await expect(handlers.getSpec({ analysisId: 'nope' })).rejects.toThrow('Invalid analysis id');
    });

    test('an expired key tells the assistant how to sign in again', async () => {
        get.mockRejectedValue(httpError(401, { message: 'Unauthorized access' }));
        const handlers = buildCliMcpHandlers();
        await expect(handlers.listProjects({})).rejects.toThrow(/sra auth login/);
    });

    test('every handler is wrapped, including the remaining read and trace handlers', async () => {
        post.mockRejectedValue(httpError(403, { message: 'Missing required scope: write' }));
        get.mockRejectedValue(httpError(404, { message: 'Resource not found' }));
        const handlers = buildCliMcpHandlers();
        await expect(handlers.checkTraceability({ analysisId: 'a1', links: [{ reqId: 'FR-1', filePath: 'a.js' }] }))
            .rejects.toThrow(/Forbidden/);
        await expect(handlers.getImpact({ analysisId: 'a1', reqIds: [] })).rejects.toThrow(/Forbidden/);
        await expect(handlers.searchGraph({ projectId: 'p1', query: '' })).rejects.toThrow('Resource not found');
        await expect(handlers.listTemplates({})).rejects.toThrow('Resource not found');
        await expect(handlers.exportTable({ analysisId: 'a1', format: 'csv' })).rejects.toThrow('Resource not found');
        await expect(handlers.getSuiteTraces({ suiteId: 's1' })).rejects.toThrow('Resource not found');
    });

    test('encodes analysisId and projectId in API URLs', async () => {
        get.mockResolvedValue({ data: { nodes: [], edges: [] } });
        const handlers = buildCliMcpHandlers();
        await handlers.searchGraph({ projectId: 'proj/1?x=2', query: '' });
        expect(get).toHaveBeenCalledWith('/api/projects/proj%2F1%3Fx%3D2/graph');
    });

    test('a failed request is not hidden behind "no local spec file" when the folder has no spec', async () => {
        // getSpec and generateContracts fall back to the local spec; with none on disk the
        // fallback itself used to throw ENOENT and bury the real reason.
        get.mockRejectedValue(httpError(404, { message: 'Analysis not found' }));
        const handlers = buildCliMcpHandlers();
        await expect(handlers.getSpec({ analysisId: 'x' })).rejects.toThrow('Analysis not found');
        await expect(handlers.generateContracts({ analysisId: 'x' })).rejects.toThrow('Analysis not found');
    });

    test('keeps the original error as the cause for debugging', async () => {
        const original = httpError(400, { message: 'Invalid analysis id' });
        get.mockRejectedValue(original);
        const handlers = buildCliMcpHandlers();
        const caught = await handlers.getSpec({ analysisId: 'x' }).catch((e) => e);
        expect(caught.cause).toBe(original);
    });

    test('a successful call is unchanged', async () => {
        get.mockResolvedValue({ data: [{ id: 'p1' }, { id: 'p2' }] });
        const handlers = buildCliMcpHandlers();
        await expect(handlers.listProjects({ limit: 1 })).resolves.toEqual({ projects: [{ id: 'p1' }] });
    });
});
