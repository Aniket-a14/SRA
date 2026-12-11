import { jest, it, expect, afterEach } from '@jest/globals';
import { EventEmitter } from 'events';

/**
 * Replays analysis runs of different lengths against the progress stream, with a client that
 * behaves like the web app's useAnalysisProgress: when a stream ends without a terminal event it
 * reconnects after 1.5 seconds (Linear ANI-7). The pass threshold, for every run length:
 * - no single stream stays open for 300 seconds, Vercel's limit;
 * - the client gets exactly one terminal event;
 * - it gets it within the reconnect delay of the run finishing, so no finish is lost between
 *   two streams.
 */
const RECONNECT_MS = 1500;
const VERCEL_LIMIT_MS = 300_000;

// Plain functions rather than jest.fn, so the suite's clearMocks/restoreMocks settings cannot
// reset them between runs.
const run = { status: 'IN_PROGRESS', subscribers: new Set() };

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        analysis: {
            findFirst: async () => ({ id: 'a1', userId: 'user-1', projectId: null, status: run.status, metadata: {} })
        }
    }
}));
jest.unstable_mockModule('../../src/services/analysisService.js', () => ({
    getAnalysisById: async () => ({ id: 'a1', status: run.status, resultQuality: 'FULL', metadata: {} })
}));
jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: () => ({
        duplicate: () => {
            const subscriber = new EventEmitter();
            subscriber.subscribe = async () => { run.subscribers.add(subscriber); return 1; };
            subscriber.unsubscribe = async () => { run.subscribers.delete(subscriber); return 1; };
            subscriber.quit = async () => { run.subscribers.delete(subscriber); return 'OK'; };
            return subscriber;
        }
    })
}));

const { streamAnalysisProgress } = await import('../../src/controllers/streamController.js');

afterEach(() => {
    jest.useRealTimers();
});

it.each([
    { label: '45 seconds', runMs: 45_000 },
    { label: '299 seconds', runMs: 299_000 },
    { label: '10 minutes', runMs: 600_000 },
    { label: '30 minutes', runMs: 1_800_000 }
])('a $label run reaches the client exactly once, over streams shorter than 300 seconds', async ({ runMs }) => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    run.status = 'IN_PROGRESS';
    run.subscribers.clear();

    const finishAt = Date.now() + runMs;
    const streams = [];
    let terminalEvents = 0;
    let terminalAt = null;

    const connect = async () => {
        const stream = { openedAt: Date.now(), closedAt: null, gotTerminal: false };
        streams.push(stream);
        const req = new EventEmitter();
        req.params = { id: 'a1' };
        req.user = { userId: 'user-1' };
        const res = new EventEmitter();
        res.writeHead = () => {};
        res.write = (chunk) => {
            if (chunk.startsWith('data: ') && JSON.parse(chunk.slice(6)).terminal) {
                terminalEvents += 1;
                terminalAt = Date.now();
                stream.gotTerminal = true;
            }
            return true;
        };
        res.end = () => {
            if (stream.closedAt !== null) return;
            stream.closedAt = Date.now();
            if (!stream.gotTerminal) setTimeout(connect, RECONNECT_MS);
        };
        await streamAnalysisProgress(req, res, () => {});
    };

    // The worker finishes: the row turns COMPLETED, then the terminal event is published.
    setTimeout(() => {
        run.status = 'COMPLETED';
        for (const subscriber of run.subscribers) {
            subscriber.emit('message', 'analysis:progress:a1', JSON.stringify({ stage: 'completed', terminal: true, status: 'COMPLETED' }));
        }
    }, runMs);

    await connect();
    await jest.advanceTimersByTimeAsync(runMs + VERCEL_LIMIT_MS);

    expect(terminalEvents).toBe(1);
    expect(terminalAt - finishAt).toBeLessThanOrEqual(RECONNECT_MS);
    for (const stream of streams) {
        expect(stream.closedAt).not.toBeNull();
        expect(stream.closedAt - stream.openedAt).toBeLessThan(VERCEL_LIMIT_MS);
    }
    expect(run.subscribers.size).toBe(0);
    if (runMs > VERCEL_LIMIT_MS) expect(streams.length).toBeGreaterThan(1);
});
