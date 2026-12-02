import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

const workerBudget = new AsyncLocalStorage();
const DEFAULT_WORKER_ATTEMPT_MS = 60000;
const parsedAttemptMs = parseInt(process.env.PROVIDER_ATTEMPT_TIMEOUT_MS || '', 10);
const WORKER_ATTEMPT_MS = Number.isInteger(parsedAttemptMs) && parsedAttemptMs > 0
    ? parsedAttemptMs
    : DEFAULT_WORKER_ATTEMPT_MS;
export const PROVIDER_TIMEOUT = 'PROVIDER_TIMEOUT';

export const withWorkerBudget = (budget, work) => workerBudget.run(budget, work);

/** One attempt, including the response stream. Cancel the transport and always clear the timer. */
export async function withProviderDeadline(work, timeoutMs = 360000) {
    const budget = workerBudget.getStore();
    const remaining = budget?.remainingMs() ?? Infinity;
    const SAFETY_HEADROOM_MS = 10000;
    const cappedRemaining = Number.isFinite(remaining) && remaining > SAFETY_HEADROOM_MS + 2000
        ? remaining - SAFETY_HEADROOM_MS
        : remaining;
    const attemptMs = Math.min(timeoutMs, budget ? WORKER_ATTEMPT_MS : Infinity);
    const error = Object.assign(new Error('AI Request Timeout'), {
        code: PROVIDER_TIMEOUT,
        invocationDeadline: remaining <= attemptMs
    });
    if (remaining <= 0) throw error;
    const controller = new AbortController();
    let timer;
    try {
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
                reject(error);
                controller.abort(error);
            }, Math.min(cappedRemaining, attemptMs));
        });
        return await Promise.race([work(controller.signal), timeout]);
    } finally {
        clearTimeout(timer);
    }
}

export async function waitForProviderRetry(ms) {
    const remaining = workerBudget.getStore()?.remainingMs() ?? Infinity;
    if (remaining <= ms) {
        throw Object.assign(new Error('AI Request Timeout'), { code: PROVIDER_TIMEOUT, invocationDeadline: true });
    }
    await sleep(ms);
}
