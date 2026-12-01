import { describe, it, expect, jest } from '@jest/globals';
import { fetchWithRetry } from '../scripts/prewarm-cache.mjs';

describe('prewarm-cache fetchWithRetry', () => {
    it('retries transient HTTP errors (such as GitHub CDN 618) and succeeds', async () => {
        const fetchImpl = jest
            .fn()
            .mockResolvedValueOnce({ ok: false, status: 618, statusText: '' })
            .mockResolvedValueOnce({ ok: false, status: 503, statusText: 'Service Unavailable' })
            .mockResolvedValueOnce({ ok: true, status: 200, statusText: 'OK' });
        const sleepImpl = jest.fn().mockResolvedValue(undefined);
        const onRetry = jest.fn();

        const res = await fetchWithRetry('https://example.com/tectonic.tar.gz', {
            attempts: 4,
            baseDelayMs: 100,
            fetchImpl,
            sleepImpl,
            onRetry
        });

        expect(res.ok).toBe(true);
        expect(fetchImpl).toHaveBeenCalledTimes(3);
        expect(sleepImpl.mock.calls).toEqual([[100], [200]]);
        expect(onRetry).toHaveBeenCalledTimes(2);
    });

    it('retries thrown network errors and rejects after exhausting attempts', async () => {
        const fetchImpl = jest.fn().mockRejectedValue(new Error('network timeout'));
        const sleepImpl = jest.fn().mockResolvedValue(undefined);

        await expect(
            fetchWithRetry('https://example.com/tectonic.tar.gz', {
                attempts: 3,
                baseDelayMs: 50,
                fetchImpl,
                sleepImpl
            })
        ).rejects.toThrow('network timeout');

        expect(fetchImpl).toHaveBeenCalledTimes(3);
        expect(sleepImpl.mock.calls).toEqual([[50], [100]]);
    });
});
