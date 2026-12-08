import { describe, it, expect, jest, beforeEach } from '@jest/globals';

/**
 * Analyses in one project often describe the same facts, so one edge is supported by several of
 * them. These run against a small stateful store, because the faults were in what a later read
 * or re-run saw, which call-by-call mocks cannot show.
 */
const db = { nodes: [], edges: [], seq: 0 };

const matches = (row, where = {}) =>
    Object.entries(where).every(([key, want]) => {
        if (want && typeof want === 'object' && 'in' in want) return want.in.includes(row[key]);
        if (want && typeof want === 'object' && 'notIn' in want) return !want.notIn.includes(row[key]);
        return row[key] === want;
    });
const copy = (row) => structuredClone(row);

const graphNode = {
    findMany: jest.fn(async ({ where }) => db.nodes.filter((n) => matches(n, where)).map(copy)),
    createManyAndReturn: jest.fn(async ({ data }) => data.map((d) => {
        const row = { id: `n${++db.seq}`, ...d };
        db.nodes.push(row);
        return copy(row);
    }))
};
const graphEdge = {
    findMany: jest.fn(async ({ where }) => db.edges.filter((e) => matches(e, where)).map(copy)),
    update: jest.fn(async ({ where, data }) => Object.assign(db.edges.find((e) => e.id === where.id), data)),
    updateMany: jest.fn(async ({ where, data }) => db.edges.filter((e) => matches(e, where)).forEach((e) => Object.assign(e, data))),
    createMany: jest.fn(async ({ data }) => data.forEach((d) => db.edges.push({ id: `e${++db.seq}`, isActive: true, ...d })))
};
const analysis = { findFirst: jest.fn(async () => null) };
const prisma = { graphNode, graphEdge, analysis, $transaction: jest.fn(async (fn) => fn({ graphNode, graphEdge })) };

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: prisma }));
const ownership = await import('../../src/utils/ownership.js');
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({ ...ownership, assertProjectAccess: jest.fn() }));

const { storeGraph, getFullProjectGraph } = await import('../../src/services/knowledge/graphService.js');

const LOGIN = {
    nodes: [{ name: 'Nurse', type: 'ACTOR' }, { name: 'Alarm', type: 'FEATURE' }],
    edges: [{ source: 'Nurse', target: 'Alarm', relation: 'USES' }]
};
const OTHER = {
    nodes: [{ name: 'Sensor', type: 'SYSTEM' }, { name: 'Reading', type: 'DATA_ENTITY' }],
    edges: [{ source: 'Sensor', target: 'Reading', relation: 'UPDATES' }]
};
const store = (graph, analysisId) => storeGraph(graph, 'p1', prisma, analysisId);
const relations = async (analysisId) =>
    (await getFullProjectGraph('p1', 'u1', { analysisId })).edges.map((e) => e.relation).sort();

describe('knowledge graph edges shared between analyses', () => {
    beforeEach(() => {
        db.nodes = [];
        db.edges = [];
        db.seq = 0;
    });

    it('shows a shared edge to every analysis that found it, not only the first', async () => {
        await store(LOGIN, 'a1');
        await store(LOGIN, 'a2');

        expect(await relations('a1')).toEqual(['USES']);
        expect(await relations('a2')).toEqual(['USES']);
        expect((await getFullProjectGraph('p1', 'u1', { analysisId: 'a2' })).nodes).toHaveLength(2);
        expect(db.edges).toHaveLength(1);
    });

    it('keeps the first analysis on its edge when it is run again', async () => {
        await store(LOGIN, 'a1');
        await store(LOGIN, 'a2');
        await store(LOGIN, 'a1');

        expect(await relations('a1')).toEqual(['USES']);
        expect(await relations('a2')).toEqual(['USES']);
    });

    it('keeps an edge another analysis relies on when a re-run no longer mentions its nodes', async () => {
        await store(LOGIN, 'a1');
        await store(LOGIN, 'a2');
        await store(OTHER, 'a1');

        expect(await relations('a1')).toEqual(['UPDATES']);
        expect(await relations('a2')).toEqual(['USES']);
    });

    it('does not bring back old supporters when a dropped edge is found again', async () => {
        await store(LOGIN, 'a1');
        await store(LOGIN, 'a2');
        await store(OTHER, 'a1');
        await store(OTHER, 'a2');
        await store(LOGIN, 'a3');

        expect(await relations('a1')).toEqual(['UPDATES']);
        expect(await relations('a2')).toEqual(['UPDATES']);
        expect(await relations('a3')).toEqual(['USES']);
    });
});
