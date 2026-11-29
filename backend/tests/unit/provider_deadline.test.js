import { expect, it, jest } from '@jest/globals';
import { withProviderDeadline, waitForProviderRetry, withWorkerBudget } from '../../src/utils/providerDeadline.js';

it('aborts a provider transport at the invocation deadline', async () => {
    jest.useFakeTimers();
    try {
        let transport;
        const result = withWorkerBudget({ remainingMs: () => 1000 }, () =>
            withProviderDeadline(signal => {
                transport = signal;
                return new Promise(() => {});
            }));
        const assertion = expect(result).rejects.toMatchObject({ invocationDeadline: true });
        await jest.advanceTimersByTimeAsync(1000);
        await assertion;
        expect(transport.aborted).toBe(true);
        expect(jest.getTimerCount()).toBe(0);
    } finally {
        jest.useRealTimers();
    }
});

it('clears the timer on success and prevents backoff past the worker deadline', async () => {
    jest.useFakeTimers();
    try {
        await withWorkerBudget({ remainingMs: () => 500 }, async () => {
            await expect(withProviderDeadline(() => Promise.resolve('answer'))).resolves.toBe('answer');
            await expect(waitForProviderRetry(1500)).rejects.toMatchObject({ invocationDeadline: true });
        });
        expect(jest.getTimerCount()).toBe(0);
    } finally {
        jest.useRealTimers();
    }
});
