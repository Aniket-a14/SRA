import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { dailyQuota429 } from '../helpers/genaiApiError.js';

const mockPrisma = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    modelQuotaState: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        upsert: jest.fn()
    }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}));

const {
    pacificDateString, nextPacificMidnight, recordUsage, recordExhausted, listQuotaStates, isModelExhausted,
    condenseProviderError
} = await import('../../src/services/providers/modelQuotaService.js');

beforeEach(() => jest.clearAllMocks());

describe('the usage day', () => {
    it('is a Pacific day, because that is when Gemini refills RPD', () => {
        // 07:00 UTC on the 27th is still 00:00 Pacific on the 27th (PDT, UTC-7) — the moment
        // the allowance resets. A UTC-based day would have rolled the counter seven hours
        // early and shown a fresh allowance the provider had not granted.
        expect(pacificDateString(new Date('2026-07-27T06:59:00Z'))).toBe('2026-07-26');
        expect(pacificDateString(new Date('2026-07-27T07:01:00Z'))).toBe('2026-07-27');
    });

    it('projects the next reset to the next midnight Pacific', () => {
        const reset = nextPacificMidnight(new Date('2026-07-26T20:00:00Z')); // 13:00 PDT
        expect(reset.toISOString()).toBe('2026-07-27T07:00:00.000Z');
    });
});

describe('recordUsage', () => {
    it('executes atomic SQL INSERT ... ON CONFLICT DO UPDATE with provider headers', async () => {
        await recordUsage({
            userId: 'u1', provider: 'OPENAI', modelName: 'gpt-x',
            rateLimit: { requestLimit: 500, requestsRemaining: 499, tokensRemaining: 10000, resetsAt: new Date() }
        });

        expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
        const call = mockPrisma.$executeRaw.mock.calls[0];
        const sql = call[0].join('?');
        expect(sql).toContain('ON CONFLICT ("userId", "provider", "modelName") DO UPDATE');
        expect(call).toContain('PROVIDER');
        expect(call).toContain(499);
        expect(call).toContain(10000);
    });

    it('falls back to COUNTED source when the provider reports nothing (Gemini)', async () => {
        await recordUsage({ userId: 'u1', provider: 'GEMINI', modelName: 'gemini-x', rateLimit: null });

        expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
        const call = mockPrisma.$executeRaw.mock.calls[0];
        const sql = call[0].join('?');
        expect(sql).toContain('WHEN "ModelQuotaState"."usageDate" = ? THEN "ModelQuotaState"."requestsUsed" + 1');
        expect(call).toContain('COUNTED');
    });

    it('preserves exhaustedAt when exhausted after callStartedAt', async () => {
        const callStartedAt = new Date('2026-07-27T10:00:00Z');
        await recordUsage({ userId: 'u1', provider: 'GEMINI', modelName: 'gemini-x', callStartedAt });

        const call = mockPrisma.$executeRaw.mock.calls[0];
        const sql = call[0].join('?');
        expect(sql).toContain('"ModelQuotaState"."exhaustedAt" <= ? THEN NULL');
        expect(call).toContain(callStartedAt);
    });

    it('never lets a bookkeeping failure break the run it is observing', async () => {
        mockPrisma.$executeRaw.mockRejectedValue(new Error('db down'));
        await expect(recordUsage({ userId: 'u1', provider: 'GEMINI', modelName: 'm' })).resolves.toBeUndefined();
    });
});

describe('recordExhausted', () => {
    it('uses midnight Pacific for a daily cap, not the short retryDelay Gemini also sends', async () => {
        await recordExhausted({
            userId: 'u1', provider: 'GEMINI', modelName: 'gemini-x',
            limit: 20, retryAfterMs: 54000, perDay: true, message: 'quota exceeded'
        });

        expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
        const call = mockPrisma.$executeRaw.mock.calls[0];
        const sql = call[0].join('?');
        expect(sql).toContain('GREATEST(COALESCE("ModelQuotaState"."exhaustedAt"');
        expect(call).toContain(20);
        expect(call).toContain('DAILY');
    });

    it('honours retry-after for a per-minute limit and distinguishes BILLING vs WINDOW', async () => {
        await recordExhausted({
            userId: 'u1', provider: 'OPENAI', modelName: 'gpt-x',
            retryAfterMs: 30000, perDay: false, message: 'insufficient_quota'
        });
        const call = mockPrisma.$executeRaw.mock.calls[0];
        const dates = call.filter(v => v instanceof Date);
        const resetsAt = dates[dates.length - 2];
        expect(resetsAt.getTime() - Date.now()).toBeLessThan(60 * 1000);
        expect(call).toContain('BILLING');
    });
});

describe('listQuotaStates', () => {
    it('clears an exhaustion whose reset has passed', async () => {
        mockPrisma.modelQuotaState.findMany.mockResolvedValue([{
            provider: 'GEMINI', modelName: 'g', source: 'COUNTED',
            requestLimit: 20, requestsRemaining: 0, tokensRemaining: null,
            requestsUsed: 20, usageDate: pacificDateString(),
            exhaustedAt: new Date(Date.now() - 90000000), resetsAt: new Date(Date.now() - 1000),
            lastErrorText: 'spent'
        }]);

        const [row] = await listQuotaStates('u1');
        expect(row.isExhausted).toBe(false);
        expect(row.lastErrorText).toBeNull();
    });

    it('derives remaining for COUNTED rows and marks stale days as unused', async () => {
        mockPrisma.modelQuotaState.findMany.mockResolvedValue([{
            provider: 'GEMINI', modelName: 'g', source: 'COUNTED',
            requestLimit: 20, requestsRemaining: null, tokensRemaining: null,
            requestsUsed: 18, usageDate: '1999-01-01',
            exhaustedAt: null, resetsAt: null, lastErrorText: null
        }]);

        const [row] = await listQuotaStates('u1');
        expect(row.requestsUsed).toBe(0);
        expect(row.requestsRemaining).toBe(20);
    });

    it('reports zero remaining when exhausted, even though our own count says otherwise', async () => {
        // Caught live: the provider 429'd after a single call through this platform, because
        // the same key had been spent elsewhere. Deriving remaining from our own tally then
        // reported "19 of 20 left" on a model that could not serve a single request.
        mockPrisma.modelQuotaState.findMany.mockResolvedValue([{
            provider: 'GEMINI', modelName: 'gemini-3.5-flash', source: 'COUNTED',
            requestLimit: 20, requestsRemaining: 0, tokensRemaining: null,
            requestsUsed: 1, usageDate: pacificDateString(),
            exhaustedAt: new Date(), resetsAt: new Date(Date.now() + 3600000),
            lastErrorText: 'quota exceeded'
        }]);

        const [row] = await listQuotaStates('u1');
        expect(row.isExhausted).toBe(true);
        expect(row.requestsRemaining).toBe(0);
    });

    it('reports the provider figure verbatim for PROVIDER rows', async () => {
        mockPrisma.modelQuotaState.findMany.mockResolvedValue([{
            provider: 'CLAUDE', modelName: 'c', source: 'PROVIDER',
            requestLimit: 1000, requestsRemaining: 998, tokensRemaining: 50000,
            requestsUsed: 2, usageDate: pacificDateString(),
            exhaustedAt: null, resetsAt: null, lastErrorText: null
        }]);

        const [row] = await listQuotaStates('u1');
        expect(row.requestsRemaining).toBe(998);
        expect(row.tokensRemaining).toBe(50000);
    });
});

describe('isModelExhausted', () => {
    it('does not block a run when the bookkeeping table is unavailable', async () => {
        mockPrisma.modelQuotaState.findUnique.mockRejectedValue(new Error('db down'));
        await expect(isModelExhausted('u1', 'GEMINI', 'm')).resolves.toBe(false);
    });
});

describe('condenseProviderError', () => {
    it('strips the google.rpc detail array that makes the message unreadable', () => {
        // Captured live. Everything from `[{"@type"` on is machine payload; rendering it in
        // the UI produced a wall of JSON where a one-line reason belonged.
        const raw = '[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent: '
            + '[429 Too Many Requests] You exceeded your current quota, please check your plan and billing details. '
            + 'For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. '
            + '* Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, model: gemini-3.5-flash '
            + 'Please retry in 39s. [{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaValue":"20"}]}]';

        const clean = condenseProviderError(raw);
        expect(clean).not.toContain('@type');
        expect(clean).not.toContain('generativelanguage.googleapis.com/v1beta');
        // The parts a person can act on survive.
        expect(clean).toContain('exceeded your current quota');
        expect(clean).toContain('limit: 20');
        expect(clean.length).toBeLessThanOrEqual(300);
    });

    it('reads the human sentence out of a @google/genai ApiError, whose message is the raw JSON body', () => {
        // Without this the stored lastErrorText was `{"error":{"code":429,"message":"You exceeded...`
        // cut at 300 characters, which is what the quota panel and notifications then showed.
        const { message } = dailyQuota429();
        expect(message.startsWith('{')).toBe(true);

        const clean = condenseProviderError(message);
        expect(clean.startsWith('{')).toBe(false);
        expect(clean).not.toContain('@type');
        expect(clean).not.toContain('"code"');
        expect(clean).toContain('exceeded your current quota');
        expect(clean).toContain('limit: 20');
        expect(clean.length).toBeLessThanOrEqual(300);
    });

    it('keeps a JSON-looking message whole when it is not a Google error body', () => {
        expect(condenseProviderError('{"detail":"nope"}')).toBe('{"detail":"nope"}');
    });

    it('leaves an already-short message alone, and handles nothing', () => {
        expect(condenseProviderError('Rate limit reached.')).toBe('Rate limit reached.');
        expect(condenseProviderError(null)).toBeNull();
    });
});
