import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { EventEmitter } from 'events';

const mockFindFirst = jest.fn();
jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: { analysis: { findFirst: mockFindFirst } }
}));
const mockGetAnalysisById = jest.fn();
jest.unstable_mockModule('../../src/services/analysisService.js', () => ({
    getAnalysisById: mockGetAnalysisById
}));

const mockGetRedisClient = jest.fn();
jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: mockGetRedisClient
}));

const {
    streamAnalysisProgress,
    PROGRESS_STREAM_ROTATE_MIN_MS,
    PROGRESS_STREAM_ROTATE_MAX_MS
} = await import('../../src/controllers/streamController.js');

function makeRes() {
    const res = new EventEmitter();
    res.writeHead = jest.fn();
    res.write = jest.fn().mockReturnValue(true);
    res.end = jest.fn();
    return res;
}

function makeReq(id = 'a1') {
    const req = new EventEmitter();
    req.params = { id };
    req.user = { userId: 'user-1' };
    return req;
}

describe('streamAnalysisProgress', () => {
    let next;

    beforeEach(() => {
        mockGetAnalysisById.mockReset();
        mockGetRedisClient.mockReset();
        next = jest.fn();
    });

    it('forwards ownership/404 errors from getAnalysisById to next() without opening the stream', async () => {
        const notFound = new Error('Analysis not found');
        notFound.statusCode = 404;
        mockGetAnalysisById.mockRejectedValue(notFound);

        const req = makeReq();
        const res = makeRes();
        await streamAnalysisProgress(req, res, next);

        expect(next).toHaveBeenCalledWith(notFound);
        expect(res.writeHead).not.toHaveBeenCalled();
    });

    it('answers immediately from the DB and closes for an already-terminal analysis', async () => {
        mockGetAnalysisById.mockResolvedValue({ status: 'COMPLETED', resultQuality: 'FULL' });

        const req = makeReq();
        const res = makeRes();
        await streamAnalysisProgress(req, res, next);

        expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'Content-Type': 'text/event-stream' }));
        expect(res.write).toHaveBeenCalledTimes(1);
        const payload = JSON.parse(res.write.mock.calls[0][0].replace(/^data: /, ''));
        expect(payload).toMatchObject({ terminal: true, status: 'COMPLETED' });
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('includes qualityGateStatus and needsWorkReasons on terminal snapshot when NEEDS_WORK', async () => {
        mockGetAnalysisById.mockResolvedValue({
            status: 'COMPLETED',
            resultQuality: 'PARTIAL',
            qualityGateStatus: 'NEEDS_WORK',
            needsWorkReasons: ['Missing requirement prose in Librarian Overrides.']
        });

        const req = makeReq();
        const res = makeRes();
        await streamAnalysisProgress(req, res, next);

        const payload = JSON.parse(res.write.mock.calls[0][0].replace(/^data: /, ''));
        expect(payload).toMatchObject({
            terminal: true,
            status: 'COMPLETED',
            resultQuality: 'PARTIAL',
            qualityGateStatus: 'NEEDS_WORK',
            needsWorkReasons: ['Missing requirement prose in Librarian Overrides.'],
            message: 'Analysis finished, but needs work.'
        });
    });

    it('degrades gracefully to a terminal "unavailable" event when Redis is not configured', async () => {
        mockGetAnalysisById.mockResolvedValue({ status: 'IN_PROGRESS' });
        mockGetRedisClient.mockReturnValue(null);

        const req = makeReq();
        const res = makeRes();
        await streamAnalysisProgress(req, res, next);

        const payload = JSON.parse(res.write.mock.calls[0][0].replace(/^data: /, ''));
        expect(payload).toMatchObject({ stage: 'unavailable', terminal: true });
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('subscribes on a duplicated connection (never the shared client) and relays published messages', async () => {
        mockGetAnalysisById.mockResolvedValue({ status: 'IN_PROGRESS' });

        const subscriber = new EventEmitter();
        subscriber.subscribe = jest.fn().mockResolvedValue(1);
        subscriber.unsubscribe = jest.fn().mockResolvedValue(1);
        subscriber.quit = jest.fn().mockResolvedValue('OK');

        const sharedClient = { duplicate: jest.fn().mockReturnValue(subscriber) };
        mockGetRedisClient.mockReturnValue(sharedClient);

        const req = makeReq('a1');
        const res = makeRes();
        await streamAnalysisProgress(req, res, next);

        expect(sharedClient.duplicate).toHaveBeenCalledTimes(1);
        expect(subscriber.subscribe).toHaveBeenCalledWith('analysis:progress:a1');

        // Simulate a published progress event
        subscriber.emit('message', 'analysis:progress:a1', JSON.stringify({ stage: 'architect', message: 'Designing...' }));
        await new Promise(resolve => setImmediate(resolve));
        expect(res.write).toHaveBeenCalledWith(expect.stringContaining('"stage":"architect"'));
        expect(res.end).not.toHaveBeenCalled();

        // A terminal event should trigger cleanup
        subscriber.emit('message', 'analysis:progress:a1', JSON.stringify({ stage: 'completed', terminal: true }));
        await new Promise(resolve => setImmediate(resolve));
        expect(subscriber.unsubscribe).toHaveBeenCalledTimes(1);
        expect(subscriber.quit).toHaveBeenCalledTimes(1);
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('ignores a terminal event from a previous dispatch', async () => {
        mockGetAnalysisById.mockResolvedValue({ status: 'IN_PROGRESS' });
        mockFindFirst.mockResolvedValue({ status: 'FAILED', metadata: { workerDispatchId: 'new' } });
        const subscriber = new EventEmitter();
        subscriber.subscribe = jest.fn().mockResolvedValue(1);
        subscriber.unsubscribe = jest.fn().mockResolvedValue(1);
        subscriber.quit = jest.fn().mockResolvedValue('OK');
        mockGetRedisClient.mockReturnValue({ duplicate: () => subscriber });
        const res = makeRes();
        await streamAnalysisProgress(makeReq(), res, next);
        subscriber.emit('message', '', JSON.stringify({ terminal: true, status: 'FAILED', dispatchId: 'old' }));
        await new Promise(resolve => setImmediate(resolve));
        expect(res.end).not.toHaveBeenCalled();
        expect(res.write).not.toHaveBeenCalled();
        subscriber.emit('message', '', JSON.stringify({ terminal: true, status: 'FAILED', dispatchId: 'new' }));
        await new Promise(resolve => setImmediate(resolve));
        expect(res.end).toHaveBeenCalledTimes(1);
        expect(res.write.mock.calls[0][0]).not.toContain('dispatchId');
    });

    it('cleans up the subscriber when the client disconnects', async () => {
        mockGetAnalysisById.mockResolvedValue({ status: 'PENDING' });

        const subscriber = new EventEmitter();
        subscriber.subscribe = jest.fn().mockResolvedValue(1);
        subscriber.unsubscribe = jest.fn().mockResolvedValue(1);
        subscriber.quit = jest.fn().mockResolvedValue('OK');
        mockGetRedisClient.mockReturnValue({ duplicate: () => subscriber });

        const req = makeReq('a1');
        const res = makeRes();
        await streamAnalysisProgress(req, res, next);

        req.emit('close');
        await new Promise(resolve => setImmediate(resolve));

        expect(subscriber.unsubscribe).toHaveBeenCalledTimes(1);
        expect(subscriber.quit).toHaveBeenCalledTimes(1);
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('emits terminal snapshot and closes if status finished during Redis subscribe handshake', async () => {
        mockGetAnalysisById
            .mockResolvedValueOnce({ status: 'IN_PROGRESS' })
            .mockResolvedValueOnce({ status: 'COMPLETED', resultQuality: 'HIGH' });

        const subscriber = new EventEmitter();
        subscriber.subscribe = jest.fn().mockResolvedValue(1);
        subscriber.unsubscribe = jest.fn().mockResolvedValue(1);
        subscriber.quit = jest.fn().mockResolvedValue('OK');
        mockGetRedisClient.mockReturnValue({ duplicate: () => subscriber });

        const res = makeRes();
        await streamAnalysisProgress(makeReq('a1'), res, next);

        expect(res.write).toHaveBeenCalledWith(expect.stringContaining('"stage":"completed"'));
        expect(res.end).toHaveBeenCalledTimes(1);
        expect(subscriber.unsubscribe).toHaveBeenCalledTimes(1);
    });

    describe('ends a long-running stream before the 300-second Vercel limit (ANI-7)', () => {
        afterEach(() => {
            jest.useRealTimers();
        });

        function liveSubscriber() {
            const subscriber = new EventEmitter();
            subscriber.subscribe = jest.fn().mockResolvedValue(1);
            subscriber.unsubscribe = jest.fn().mockResolvedValue(1);
            subscriber.quit = jest.fn().mockResolvedValue('OK');
            return subscriber;
        }

        it('keeps the window under 300 seconds', () => {
            expect(PROGRESS_STREAM_ROTATE_MIN_MS).toBeLessThan(PROGRESS_STREAM_ROTATE_MAX_MS);
            expect(PROGRESS_STREAM_ROTATE_MAX_MS).toBeLessThan(300_000);
        });

        it('closes the stream and the subscriber, without a terminal event, inside the window', async () => {
            jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
            mockGetAnalysisById.mockResolvedValue({ status: 'IN_PROGRESS' });
            // The 20-second access re-check keeps finding the analysis, so only the rotation can close it.
            mockFindFirst.mockResolvedValue({ id: 'a1', userId: 'user-1', projectId: null, status: 'IN_PROGRESS' });
            const subscriber = liveSubscriber();
            mockGetRedisClient.mockReturnValue({ duplicate: () => subscriber });

            const res = makeRes();
            await streamAnalysisProgress(makeReq('a1'), res, next);

            await jest.advanceTimersByTimeAsync(PROGRESS_STREAM_ROTATE_MIN_MS - 1);
            expect(res.end).not.toHaveBeenCalled();

            await jest.advanceTimersByTimeAsync(PROGRESS_STREAM_ROTATE_MAX_MS - PROGRESS_STREAM_ROTATE_MIN_MS + 1);
            expect(res.end).toHaveBeenCalledTimes(1);
            expect(subscriber.unsubscribe).toHaveBeenCalledTimes(1);
            expect(subscriber.quit).toHaveBeenCalledTimes(1);
            const events = res.write.mock.calls.map(([chunk]) => chunk).filter((chunk) => chunk.startsWith('data: '));
            expect(events.some((chunk) => chunk.includes('"terminal":true'))).toBe(false);
        });

        it('does not close twice when the client already left', async () => {
            jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
            mockGetAnalysisById.mockResolvedValue({ status: 'IN_PROGRESS' });
            const subscriber = liveSubscriber();
            mockGetRedisClient.mockReturnValue({ duplicate: () => subscriber });

            const req = makeReq('a1');
            const res = makeRes();
            await streamAnalysisProgress(req, res, next);
            req.emit('close');
            await jest.advanceTimersByTimeAsync(PROGRESS_STREAM_ROTATE_MAX_MS + 1);

            expect(subscriber.quit).toHaveBeenCalledTimes(1);
            expect(res.end).toHaveBeenCalledTimes(1);
        });
    });
});
