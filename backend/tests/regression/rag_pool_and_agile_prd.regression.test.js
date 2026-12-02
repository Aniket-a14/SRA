import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

/**
 * Regression suite for production findings observed on 2026-12-02:
 * 1. Concurrent RAG hybrid retrieval exhausting Vercel DB_POOL_MAX=2 and failing with
 *    "Transaction API error: Unable to start a transaction in the given time."
 * 2. Agile PRD buildFormatSchema leaving all sections (except diagrams) optional, causing
 *    models to omit overview/objectives/personas and enter expensive repair loops.
 * 3. ReviewerAgent starving on mediumJson thinking budget and light-tier surgical repair
 *    requesting unbounded srsRefinement headroom.
 */

let inFlightDbOps = 0;
let peakInFlightDbOps = 0;
let txOptionsSeen = [];

const mockQueryRaw = jest.fn(async () => {
    inFlightDbOps += 1;
    peakInFlightDbOps = Math.max(peakInFlightDbOps, inFlightDbOps);
    if (inFlightDbOps > 1) {
        inFlightDbOps -= 1;
        throw new Error('Transaction API error: Unable to start a transaction in the given time.');
    }
    await new Promise((r) => setTimeout(r, 5));
    inFlightDbOps -= 1;
    return [];
});

const mockTransaction = jest.fn(async (fn, opts) => {
    txOptionsSeen.push(opts || null);
    inFlightDbOps += 1;
    peakInFlightDbOps = Math.max(peakInFlightDbOps, inFlightDbOps);
    if (inFlightDbOps > 1) {
        inFlightDbOps -= 1;
        throw new Error('Transaction API error: Unable to start a transaction in the given time.');
    }
    await new Promise((r) => setTimeout(r, 5));
    const tx = {
        $executeRawUnsafe: jest.fn(async () => 0),
        $queryRaw: jest.fn(async () => [])
    };
    try {
        return await fn(tx);
    } finally {
        inFlightDbOps -= 1;
    }
});

const mockEmbedText = jest.fn(async () => [0.1, 0.2, 0.3]);
const mockTraverseGraph = jest.fn(async () => null);
const mockLoggerError = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $queryRaw: mockQueryRaw,
        $transaction: mockTransaction
    }
}));

jest.unstable_mockModule('../../src/services/knowledge/embeddingService.js', () => ({
    embedText: mockEmbedText
}));

jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({
    traverseGraph: mockTraverseGraph
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: {
        error: mockLoggerError,
        warn: jest.fn(),
        info: jest.fn()
    }
}));

jest.unstable_mockModule('../../src/config/gemini.js', () => ({
    genAI: {}
}));

const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');
const { getFormat, buildFormatSchema } = await import('../../src/formats/index.js');
const { ReviewerAgent } = await import('../../src/agents/ReviewerAgent.js');
const { DeveloperAgent } = await import('../../src/agents/DeveloperAgent.js');

describe('Production E2E Regressions: RAG pooler serialization, Agile PRD schema, and token caps', () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
        process.env.MOCK_AI = 'false';
        process.env.VERCEL = '1';
        delete process.env.DB_POOL_MAX;
        delete process.env.RAG_DB_CONCURRENCY;
        inFlightDbOps = 0;
        peakInFlightDbOps = 0;
        txOptionsSeen = [];
        mockQueryRaw.mockClear();
        mockTransaction.mockClear();
        mockEmbedText.mockClear();
        mockLoggerError.mockClear();
    });

    afterEach(() => {
        process.env = { ...originalEnv };
    });

    it('serializes Postgres operations across 8 concurrent retrieveContext calls on Vercel DB_POOL_MAX=2', async () => {
        const queries = Array.from({ length: 8 }, (_, i) => `Feature ${i + 1}`);
        await Promise.all(queries.map((q) => retrieveContext(q, { userId: 'user-1', limit: 2, includeGraph: false })));

        expect(mockEmbedText).toHaveBeenCalledTimes(8);
        expect(peakInFlightDbOps).toBe(1);
        expect(mockLoggerError).not.toHaveBeenCalled();
        // Both dense and sparse search execute inside bounded $transaction slots (8 dense + 8 sparse).
        expect(txOptionsSeen.length).toBeGreaterThanOrEqual(16);
        expect(txOptionsSeen[0]).toEqual({ maxWait: 15000, timeout: 15000 });
    });

    it('requires every requested section and nested group field in Agile PRD schema', () => {
        const spec = getFormat('agile-prd');
        const schema = buildFormatSchema(spec, spec.chunks[0]);

        for (const sectionId of spec.chunks[0]) {
            expect(schema.required).toContain(sectionId);
        }
        expect(schema.properties.overview.required).toEqual(['vision', 'problem']);
        expect(schema.properties.personas.items.required).toEqual(['name', 'description', 'goals']);
        expect(schema.properties.glossary.items.required).toEqual(['term', 'definition']);
    });

    it('allocates srsShell headroom to ReviewerAgent and caps light-tier surgical refinement', async () => {
        const reviewer = new ReviewerAgent({ provider: 'GEMINI', modelName: 'gemini-2.5-flash', outputTokenLimit: 65536 });
        let reviewerOpts = null;
        reviewer.callLLM = jest.fn(async (_p, _t, _j, _s, _r, _d, opts) => {
            reviewerOpts = opts;
            return { status: 'APPROVED', score: 90, feedback: [] };
        });

        await reviewer.reviewSRS('Build app', { projectTitle: 'App' }, getFormat('agile-prd'));
        expect(reviewerOpts.maxOutputTokens).toBe(reviewer.tokenLimits.srsShell);

        const dev = new DeveloperAgent({ provider: 'GEMINI', modelName: 'gemini-3.5-flash-lite', outputTokenLimit: 65536 });
        let devOpts = null;
        dev.callLLM = jest.fn(async (_p, _t, _j, _s, _r, _d, opts) => {
            devOpts = opts;
            return { overview: { vision: 'v', problem: 'p' } };
        });

        await dev.refineFormatSection('Build app', {
            spec: getFormat('agile-prd'),
            sectionId: 'overview',
            sectionDraft: {},
            poOutput: {},
            architecture: null,
            feedback: [{ issue: 'Missing overview' }],
            settings: { projectName: 'App' }
        });
        expect(devOpts.maxOutputTokens).toBe(Math.min(dev.tokenLimits.srsShell, dev.tokenLimits.srsRefinement));
    });
});
