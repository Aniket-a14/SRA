import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// Every way a graph gets built (queue worker, in-process fallback, server recovery) goes through
// extractGraph, so this is the one place that has to keep contact details out of it.

const db = { $transaction: jest.fn() };
const callLLM = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db }));
jest.unstable_mockModule('../../src/agents/BaseAgent.js', () => ({
    BaseAgent: class { callLLM(...args) { return callLLM(...args); } }
}));

const { extractGraph } = await import('../../src/services/knowledge/graphService.js');

const KEY = { provider: 'OPENAI', apiKey: 'sk-test' };
const BRIEF = 'Kwabena Osei signs off each dock (zanele@acme.io, +91 98765 43210). Pickers scan each pallet.';

describe('knowledge graph extraction keeps contact details out', () => {
    let created;

    beforeEach(() => {
        jest.clearAllMocks();
        created = [];
        db.$transaction.mockImplementation((fn) => fn({
            graphNode: {
                findMany: async () => [],
                createManyAndReturn: async ({ data }) => {
                    created.push(...data.map((n) => n.name));
                    return data.map((n, i) => ({ ...n, id: `n${i}` }));
                }
            },
            graphEdge: { findMany: async () => [], createMany: jest.fn(), updateMany: jest.fn() }
        }));
        callLLM.mockResolvedValue({ nodes: [], edges: [] });
    });

    it('sends the model the text without contact details, names as written', async () => {
        await extractGraph(BRIEF, 'p1', undefined, KEY, 'a1');

        const prompt = callLLM.mock.calls[0][0];
        expect(prompt).not.toMatch(/acme\.io|98765/i);
        expect(prompt).toContain('Kwabena Osei signs off each dock');
        expect(prompt).toContain('Pickers scan each pallet.');
    });

    it('stores no node named after what was removed', async () => {
        callLLM.mockResolvedValue({
            nodes: [{ name: '[email]', type: 'ACTOR' }, { name: 'Picker', type: 'ACTOR' }, { name: 'Scan', type: 'FEATURE' }],
            edges: [{ source: '[email]', target: 'Scan', relation: 'USES' }, { source: 'Picker', target: 'Scan', relation: 'USES' }]
        });

        await extractGraph(BRIEF, 'p1', undefined, KEY, 'a1');

        expect(created).toEqual(['Picker', 'Scan']);
    });

    it('keeps a dollar pattern in the text as written', async () => {
        await extractGraph('Prices are shown as $& and $1 in the template.', 'p1', undefined, KEY, 'a1');

        expect(callLLM.mock.calls[0][0]).toContain('Prices are shown as $& and $1 in the template.');
    });

    it('reads a brief stored as a list of words before removing from it', async () => {
        await extractGraph(JSON.stringify('Call +91 98765 43210 about pallet scanning.'.split(' ')), 'p1', undefined, KEY, 'a1');

        const prompt = callLLM.mock.calls[0][0];
        expect(prompt).not.toMatch(/98765|43210/);
        expect(prompt).toContain('about pallet scanning.');
    });
});
