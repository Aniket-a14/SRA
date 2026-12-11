import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import * as Y from 'yjs';

/**
 * The sample document is what a new user with no AI key opens to see what SRA writes. These
 * tests hold it to the same bar as a generated document: the ieee830 shape the viewer reads,
 * the platform's own requirement-quality rules (scored against the sample's brief), diagrams that
 * parse, and a round trip through the collaborative editor. They also pin the service: one sample
 * per user, no model, nothing charged to the daily allowance.
 */

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
const invalidateProjectMembersCaches = jest.fn(async () => undefined);
const realOwnership = await import('../../src/utils/ownership.js');
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({ ...realOwnership, invalidateProjectMembersCaches }));

const { SAMPLE_DOCUMENT, SAMPLE_BRIEF, SAMPLE_TITLE } = await import('../../src/samples/clinicBookingSrs.js');
const { openSampleDocument, SAMPLE_SOURCE } = await import('../../src/services/sampleDocumentService.js');
const { getFormatSpec } = await import('../../src/formats/index.js');
const { normalizeFormatDoc } = await import('../../src/formats/normalize.js');
const { lintRequirements } = await import('../../src/services/qualityService.js');
const { inspectDiagramSyntax } = await import('../../src/utils/mermaidUtils.js');
const { compileDfdLevelToMermaid } = await import('../../src/utils/dfdMermaid.js');
const { hydrateYDocFromResultJson, yDocToResultJson } = await import('../../src/contracts/collab.js');

const spec = getFormatSpec('ieee830');
const features = SAMPLE_DOCUMENT.systemFeatures;
const allRequirements = features.flatMap((f) => f.functionalRequirements);

describe('the sample document content', () => {
    it('fills every section of the ieee830 format', () => {
        for (const section of spec.sections) {
            const value = SAMPLE_DOCUMENT[section.id];
            expect({ section: section.id, present: value !== undefined && value !== null }).toEqual({ section: section.id, present: true });
            for (const field of section.fields || []) {
                const fieldValue = value[field.id];
                const filled = Array.isArray(fieldValue) ? fieldValue.length > 0 : typeof fieldValue === 'string' && fieldValue.trim().length > 40;
                expect({ field: `${section.id}.${field.id}`, filled }).toEqual({ field: `${section.id}.${field.id}`, filled: true });
            }
        }
    });

    it('is a detailed specification, not a stub', () => {
        expect(features.length).toBeGreaterThanOrEqual(10);
        expect(allRequirements.length).toBeGreaterThanOrEqual(70);
        expect(Object.values(SAMPLE_DOCUMENT.nonFunctionalRequirements).flat().length).toBeGreaterThanOrEqual(25);
        expect(SAMPLE_DOCUMENT.glossary.length).toBeGreaterThanOrEqual(15);
        expect(SAMPLE_DOCUMENT.overallDescription.userClassesAndCharacteristics.length).toBeGreaterThanOrEqual(4);
    });

    it('gives every feature a priority, stimulus and response steps, and at least 5 requirements', () => {
        for (const f of features) {
            expect(f.description).toMatch(/Priority: (High|Medium|Low)\.$/);
            expect(f.stimulusResponseSequences.length).toBeGreaterThanOrEqual(3);
            expect(f.functionalRequirements.length).toBeGreaterThanOrEqual(5);
        }
    });

    it('writes every functional requirement as one unique "The system shall" statement', () => {
        for (const r of allRequirements) {
            expect(r).toMatch(/^The system shall /);
            expect(r.trim().endsWith('.')).toBe(true);
        }
        expect(new Set(allRequirements).size).toBe(allRequirements.length);
        expect(new Set(SAMPLE_DOCUMENT.glossary.map((g) => g.term.toLowerCase())).size).toBe(SAMPLE_DOCUMENT.glossary.length);
    });

    // The quality eval: the sample must pass the same deterministic checks a generated document
    // is scored with, including "every numeric target comes from the brief".
    it('passes the platform quality rules with a score of 100 against its own brief', () => {
        const result = lintRequirements(SAMPLE_DOCUMENT, null, spec, { brief: SAMPLE_BRIEF });
        expect(result.deterministicFindings).toEqual([]);
        expect(result.score).toBe(100);
    });

    it('fails the quality rules when a number the brief never gave is added (the eval can fail)', () => {
        const edited = structuredClone(SAMPLE_DOCUMENT);
        edited.nonFunctionalRequirements.performanceRequirements.push('The system shall answer every request within 7 seconds.');
        const result = lintRequirements(edited, null, spec, { brief: SAMPLE_BRIEF });
        expect(result.deterministicFindings.map((f) => f.code)).toContain('UNSUPPORTED_TARGET');
    });

    it('has diagrams that pass the platform diagram checks, data flow levels included', () => {
        const models = SAMPLE_DOCUMENT.appendices.analysisModels;
        const diagrams = [
            ['flowchartDiagram', models.flowchartDiagram.code],
            ['sequenceDiagram', models.sequenceDiagram.code],
            ['entityRelationshipDiagram', models.entityRelationshipDiagram.code],
            ...models.additionalDiagrams.map((d) => [d.type, d.code]),
            ...models.dataFlowDiagram.levels.map((l) => [`dataFlowLevel${l.level}`, compileDfdLevelToMermaid(l)])
        ];
        expect(diagrams.length).toBeGreaterThanOrEqual(8);
        for (const [key, code] of diagrams) {
            const text = typeof code === 'string' ? code : code?.code;
            expect({ key, issues: inspectDiagramSyntax(text, key) }).toEqual({ key, issues: [] });
        }
        for (const d of models.additionalDiagrams) {
            for (const k of ['type', 'title', 'appliesTo', 'rationale', 'syntaxExplanation', 'code', 'caption']) {
                expect(typeof d[k]).toBe('string');
            }
        }
    });

    it('survives a round trip through the collaborative editor unchanged, as stored', () => {
        const stored = normalizeFormatDoc({ ...structuredClone(SAMPLE_DOCUMENT), formatId: spec.id, formatName: spec.name }, spec);
        const source = hydrateYDocFromResultJson(new Y.Doc(), stored, 'ieee830');
        const replica = new Y.Doc();
        Y.applyUpdate(replica, Y.encodeStateAsUpdate(source));
        expect(yDocToResultJson(replica, {}, 'ieee830')).toEqual(stored);
    });
});

/**
 * A fake Prisma client backed by in-memory tables. `$transaction` runs callbacks for real, and the
 * advisory lock is a real per-key mutex held until the callback settles, so two concurrent calls
 * race exactly as they would against Postgres. Every call is logged in order.
 */
function fakeDb({ analyses = [], projects = [] } = {}) {
    const log = [];
    const locks = new Map();
    const store = { analyses: [...analyses], projects: [...projects] };
    const matchesSource = (row, where) => row.userId === where.userId
        && row.metadata?.source === where.metadata?.equals;
    const makeTx = (release) => ({
        $queryRaw: jest.fn(async (strings, key) => {
            log.push('lock');
            const prev = locks.get(key) || Promise.resolve();
            let unlock;
            const mine = new Promise((r) => { unlock = r; });
            locks.set(key, prev.then(() => mine));
            await prev;
            release.push(unlock);
            return [{ locked: '' }];
        }),
        analysis: {
            findFirst: jest.fn(async ({ where }) => {
                log.push('analysis.findFirst');
                if (where.metadata) {
                    const rows = store.analyses.filter((r) => r.userId === where.userId && matchesSource(r, { userId: where.userId, metadata: where.metadata }));
                    return rows.at(-1) || null;
                }
                const chain = store.analyses.filter((r) => (r.rootId || r.id) === where.rootId);
                return chain.sort((a, b) => b.version - a.version)[0] || null;
            }),
            create: jest.fn(async ({ data }) => { log.push('analysis.create'); store.analyses.push(data); return data; })
        },
        project: {
            findFirst: jest.fn(async ({ where }) => {
                log.push('project.findFirst');
                return store.projects.find((p) => p.userId === where.userId && p.name === where.name
                    && !store.analyses.some((a) => a.projectId === p.id)) || null;
            }),
            create: jest.fn(async ({ data }) => {
                log.push('project.create');
                const p = { id: `proj-${store.projects.length + 1}`, ...data };
                store.projects.push(p);
                return p;
            })
        }
    });
    const db = {
        $transaction: jest.fn(async (fn) => {
            const release = [];
            try { return await fn(makeTx(release)); } finally { release.forEach((r) => r()); }
        })
    };
    return { db, store, log };
}

describe('openSampleDocument', () => {
    beforeEach(() => invalidateProjectMembersCaches.mockClear());

    it('creates the sample in a new project in the user\'s own workspace, taking the lock before looking', async () => {
        const { db, store, log } = fakeDb();
        const out = await openSampleDocument('user-1', { db });

        expect(out.created).toBe(true);
        expect(log.indexOf('lock')).toBe(0);
        expect(log.indexOf('analysis.findFirst')).toBeGreaterThan(log.indexOf('lock'));
        expect(store.projects).toHaveLength(1);
        expect(store.projects[0]).toMatchObject({ userId: 'user-1', name: SAMPLE_TITLE });
        expect(store.analyses).toHaveLength(1);
        expect(store.analyses[0]).toMatchObject({
            id: out.id,
            rootId: out.id,
            userId: 'user-1',
            projectId: store.projects[0].id,
            status: 'COMPLETED',
            resultQuality: 'FULL',
            title: SAMPLE_TITLE,
            inputText: SAMPLE_BRIEF,
            metadata: { trigger: 'sample', source: SAMPLE_SOURCE, promptSettings: { format: 'ieee830' } }
        });
        expect(store.analyses[0].resultJson.formatId).toBe('ieee830');
        expect(store.analyses[0].resultJson.systemFeatures).toHaveLength(features.length);
        expect(invalidateProjectMembersCaches).toHaveBeenCalledWith(store.projects[0].id, 'user-1', db);
    });

    it('makes exactly one sample when two requests arrive at the same moment', async () => {
        const { db, store } = fakeDb();
        const [a, b] = await Promise.all([openSampleDocument('user-1', { db }), openSampleDocument('user-1', { db })]);

        expect(store.analyses).toHaveLength(1);
        expect(store.projects).toHaveLength(1);
        expect(a.id).toBe(b.id);
        expect([a.created, b.created].sort()).toEqual([false, true]);
    });

    it('touches only the lock, the analysis and the project tables (no allowance, no job queue)', async () => {
        const { db, log } = fakeDb();
        await openSampleDocument('user-1', { db });
        expect([...new Set(log)].sort()).toEqual(['analysis.create', 'analysis.findFirst', 'lock', 'project.create', 'project.findFirst']);
    });

    it('returns the newest version of the sample, not the first one', async () => {
        const { db, store } = fakeDb({
            analyses: [
                { id: 'an-1', rootId: 'an-1', version: 1, userId: 'user-1', projectId: 'proj-1', metadata: { source: SAMPLE_SOURCE } },
                { id: 'an-2', rootId: 'an-1', version: 2, userId: 'user-1', projectId: 'proj-1', metadata: { source: 'ai' } }
            ]
        });
        const out = await openSampleDocument('user-1', { db });
        expect(out).toEqual({ id: 'an-2', created: false });
        expect(store.analyses).toHaveLength(2);
        expect(invalidateProjectMembersCaches).not.toHaveBeenCalled();
    });

    it('reuses the empty sample project after the user deleted their sample', async () => {
        const { db, store } = fakeDb({ projects: [{ id: 'proj-old', userId: 'user-1', name: SAMPLE_TITLE }] });
        const out = await openSampleDocument('user-1', { db });
        expect(out.created).toBe(true);
        expect(store.projects).toHaveLength(1);
        expect(store.analyses[0].projectId).toBe('proj-old');
    });

    it('does not let the stored copy share objects with the bundled sample', async () => {
        const { db, store } = fakeDb();
        await openSampleDocument('user-1', { db });
        store.analyses[0].resultJson.systemFeatures[0].name = 'changed';
        expect(SAMPLE_DOCUMENT.systemFeatures[0].name).not.toBe('changed');
    });

    it('refuses to run without a user', async () => {
        const { db } = fakeDb();
        await expect(openSampleDocument(undefined, { db })).rejects.toThrow(/userId/);
    });
});
