import { describe, expect, it } from '@jest/globals';
import { buildChunks, replacesEarlierMemory, MAX_CHUNK_CHARS } from '../../src/services/knowledge/chunkBuilder.js';
import { ALL_BUILTIN_FORMAT_SPECS, buildFormatSchema, getFormatSpec } from '../../src/formats/index.js';
import { buildRequirementSheet } from '../../src/contracts/sheet.js';

/** A document with a unique marker in every text field the format's own schema asks for. */
function documentFor(spec) {
    let n = 0;
    const fill = (schema, key = '') => {
        if (schema.enum) return schema.enum[0];
        const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
        if (type === 'object' || schema.properties) {
            return Object.fromEntries(Object.entries(schema.properties || {}).map(([k, v]) => [k, fill(v, k)]));
        }
        if (type === 'array') return [fill(schema.items || { type: 'string' }, key), fill(schema.items || { type: 'string' }, key)];
        if (type === 'boolean') return true;
        if (type === 'number' || type === 'integer') return 1;
        n += 1;
        return key === 'id' ? `REQ-${n}` : `MARK${n}Z ${key}`;
    };
    return { ...fill(buildFormatSchema(spec)), formatId: spec.id };
}

const markersIn = (value) => JSON.stringify(value).match(/MARK\d+Z/g) || [];

const customSpec = {
    id: 'custom-acme-controls',
    sections: [
        { id: 'controls', title: 'Acme Controls', kind: 'requirement-group', idPrefix: 'CTL' },
        { id: 'sites', title: 'Acme Sites', kind: 'table', columns: [{ id: 'site', label: 'Site' }, { id: 'note', label: 'Note' }] }
    ]
};
const customDoc = {
    formatId: 'custom-acme-controls',
    controls: [{ id: 'CTL-1', description: 'MARK1Z badge readers', sourceId: 'URS-4' }],
    sites: [{ site: 'SITE-1', note: 'MARK2Z cold store' }],
    extraNotes: 'MARK3Z outside the template'
};

const cases = [...Object.values(ALL_BUILTIN_FORMAT_SPECS).map((spec) => [spec.id, spec, documentFor(spec)]), ['custom template', customSpec, customDoc]];

describe('every format is remembered in full', () => {
    it.each(cases)('%s: every requirement and table row reaches a chunk', (_name, spec, doc) => {
        const chunks = buildChunks(doc, spec, { analysisId: 'a' });
        const text = chunks.map((c) => c.chunkText).join('\n');
        const { rows } = buildRequirementSheet(doc, spec);
        const missing = rows.filter((row) => {
            const marks = Object.entries(row).filter(([k]) => k !== 'section').flatMap(([, v]) => String(v).match(/MARK\d+Z|REQ-\d+/g) || []);
            return marks.length > 0 && !marks.some((m) => new RegExp(`${m}(?!\\d)`).test(text));
        });
        expect(missing).toEqual([]);
    });

    it.each(cases)('%s: every piece of document text reaches a chunk', (_name, spec, doc) => {
        const text = buildChunks(doc, spec, { analysisId: 'a' }).map((c) => c.chunkText).join('\n');
        expect(markersIn(doc).filter((mark) => !text.includes(mark))).toEqual([]);
    });
});

describe('a template section named like a pipeline key', () => {
    it.each(['benchmarks', 'diff', 'qualityAudit'])('%s is still remembered', (id) => {
        const spec = { id: 'custom-x', sections: [{ id, title: 'Targets', kind: 'table', columns: [{ id: 'metric', label: 'Metric' }] }] };
        const chunks = buildChunks({ [id]: [{ metric: 'MARK1Z latency' }] }, spec, { analysisId: 'a' });
        expect(chunks.map((c) => c.chunkText).join('\n')).toContain('MARK1Z');
    });
});

describe('chunk rules', () => {
    const urs = getFormatSpec('urs');

    it('gives each requirement its own chunk, carrying its ID and format', () => {
        const doc = { userNeeds: [{ id: 'URS-001', description: 'Scan pallets.' }, { id: 'URS-002', description: 'Print labels.' }] };
        const chunks = buildChunks(doc, urs, { analysisId: 'a', version: 3 }).filter((c) => c.metadata.kind === 'requirement');
        expect(chunks.map((c) => c.metadata.reqId)).toEqual(['URS-001', 'URS-002']);
        expect(chunks[0].metadata).toMatchObject({ formatId: 'urs', version: 3 });
        expect(chunks[0].chunkText).toContain('URS-001: Scan pallets.');
        expect(chunks[0].content.description).toBe('Scan pallets.');
    });

    it.each([
        ['upstreamReqIds as the built-in schemas write it', { upstreamReqIds: 'URS-001, URS-002' }, ['URS-001', 'URS-002']],
        ['upstreamReqId', { upstreamReqId: 'URS-003' }, ['URS-003']],
        ['a list', { sourceIds: ['URS-004', 'URS-005'] }, ['URS-004', 'URS-005']],
        ['free text that is not an ID', { source: 'Steering committee minutes' }, undefined]
    ])('records links from %s', (_name, fields, expected) => {
        const doc = { designComponents: [{ id: 'DS-001', description: 'Queue scans.', ...fields }] };
        const [chunk] = buildChunks(doc, getFormatSpec('ds'), { analysisId: 'a' });
        expect(chunk.metadata.upstreamIds).toEqual(expected);
    });

    it('records the link on a table row', () => {
        const doc = { securityControls: [{ controlId: 'SC-1', area: 'Access', mechanism: 'SSO', upstreamReqId: 'URS-009' }] };
        const [chunk] = buildChunks(doc, getFormatSpec('ds'), { analysisId: 'a' });
        expect(chunk.metadata).toMatchObject({ kind: 'row', reqId: 'SC-1', upstreamIds: ['URS-009'] });
    });

    it('lets only requirement and feature statements into the shared pool', () => {
        const doc = documentFor(urs);
        doc.userNeeds[0].customAttributes = { ownerRole: 'SECRET-ROLE', priority: 'Must' };
        const chunks = buildChunks(doc, urs, { analysisId: 'a' });
        expect(new Set(chunks.filter((c) => c.poolable).map((c) => c.metadata.kind))).toEqual(new Set(['requirement']));
        expect(chunks.filter((c) => c.poolable).some((c) => c.chunkText.includes('SECRET-ROLE'))).toBe(false);
        expect(chunks.some((c) => !c.poolable && c.chunkText.includes('SECRET-ROLE'))).toBe(true);
    });

    it('keeps a custom template\'s own titles out of pooled chunks', () => {
        const pooled = buildChunks(customDoc, customSpec, { analysisId: 'a' }).filter((c) => c.poolable);
        expect(pooled.length).toBe(1);
        expect(pooled[0].chunkText).not.toContain('Acme');
        expect(JSON.stringify([pooled[0].content, pooled[0].tags])).not.toContain('Acme');
        expect(pooled[0].metadata.upstreamIds).toEqual(['URS-4']);
    });

    it('splits long text instead of dropping it, within the size limit', () => {
        const long = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ');
        const chunks = buildChunks({ userNeeds: [{ id: 'URS-009', description: long }] }, urs, { analysisId: 'a' });
        expect(chunks.length).toBeGreaterThan(1);
        expect(chunks.every((c) => c.chunkText.length <= MAX_CHUNK_CHARS)).toBe(true);
        const joined = chunks.map((c) => c.chunkText).join(' ');
        expect(joined).toContain('word0 ');
        expect(joined).toContain('word899');
    });

    it('ignores the pipeline\'s own notes about a document', () => {
        const chunks = buildChunks({ qualityAudit: { note: 'AUDITNOTE' }, promptSettings: { modelName: 'MODELNOTE' } }, urs, { analysisId: 'a' });
        expect(chunks).toEqual([]);
    });

    it('returns nothing for something that is not a document', () => {
        for (const value of [null, undefined, 'text', []]) expect(buildChunks(value, urs)).toEqual([]);
    });
});

describe('text the first version of the builder lost', () => {
    const ieee = getFormatSpec('ieee830');
    const agile = getFormatSpec('agile-prd');
    const textOf = (doc, spec = ieee) => buildChunks(doc, spec, { analysisId: 'a' }).map((c) => c.chunkText).join('\n');

    it.each([
        ['acceptance criteria written as objects', { userStories: [{ id: 'US-1', role: 'buyer', action: 'pay', acceptanceCriteria: [{ given: 'GIVEN1', when: 'WHEN1', then: 'THEN1' }] }] }, agile, ['GIVEN1', 'WHEN1', 'THEN1']],
        ['fields beside the statement', { systemFeatures: [{ name: 'Pay', functionalRequirements: [{ id: 'FR-1', description: 'DESC1', requirement: 'REQ1', action: 'ACT1', role: 'ROLE1' }] }] }, ieee, ['DESC1', 'REQ1', 'ACT1', 'ROLE1']],
        ['a rationale written as an object', { systemFeatures: [{ name: 'Pay', functionalRequirements: [{ id: 'FR-1', description: 'x', rationale: { why: 'WHY1' } }] }] }, ieee, ['WHY1']],
        ['a feature\'s second title and object description', { systemFeatures: [{ name: 'Pay', title: 'TITLE1', description: { overview: 'OVER1' }, functionalRequirements: ['The system shall pay.'] }] }, ieee, ['TITLE1', 'OVER1']],
        ['requirements written as one string', { systemFeatures: [{ name: 'Pay', requirements: 'STRINGREQ1 must happen' }] }, ieee, ['STRINGREQ1']]
    ])('keeps %s', (_name, doc, spec, expected) => {
        const text = textOf(doc, spec);
        expect(expected.filter((token) => !text.includes(token))).toEqual([]);
        expect(text).not.toContain('[object Object]');
    });

    it('puts acceptance criteria and priority into what the model is shown', () => {
        const doc = { userStories: [{ id: 'US-1', role: 'buyer', action: 'pay', acceptanceCriteria: ['Confirmed in 2s'], priority: 'Must' }] };
        const [chunk] = buildChunks(doc, agile, { analysisId: 'a' });
        expect(chunk.content).toMatchObject({ acceptanceCriteria: ['Confirmed in 2s'], priority: 'Must' });
    });

    it('gives each part of a long section its own text only', () => {
        const notes = Array.from({ length: 1500 }, (_, i) => `Paragraph ${i} describes behaviour MARK${i}X in enough words to matter for the archive.`);
        const chunks = buildChunks({ appendices: { notes } }, ieee, { analysisId: 'a' });
        const stored = chunks.reduce((n, c) => n + JSON.stringify(c.content).length, 0);
        expect(stored).toBeLessThan(2 * JSON.stringify(notes).length);
        expect(JSON.stringify(chunks.at(-1).content)).toContain('MARK1499X');
        expect(JSON.stringify(chunks.at(-1).content)).not.toContain('MARK0X');
    });

    it('shows the model a requirement\'s own title beside its statement', () => {
        const [chunk] = buildChunks({ systemFeatures: [{ name: 'Pay', functionalRequirements: [{ id: 'FR-1', title: 'Refund window', description: 'Within 30 days.' }] }] }, ieee, { analysisId: 'a' });
        expect(chunk.content.title).toBe('Refund window');
    });

    it('does not count the pipeline\'s review notes as document content', () => {
        const chunks = buildChunks({ missingLogic: ['No refund rule.'], contradictions: ['A against B.'] }, ieee, { analysisId: 'a' });
        expect(chunks).toEqual([]);
    });

    it('indexes a custom template\'s fields under its own words, not the generated ids', () => {
        const custom = { id: 'custom-x', sections: [{ id: 'section_1', title: 'Control', kind: 'group', fields: [{ id: 'field_1', label: 'Retention Period' }] }] };
        const [chunk] = buildChunks({ section_1: { field_1: 'Seven years' } }, custom, { analysisId: 'a' });
        expect(chunk.chunkText).toContain('Retention Period: Seven years');
    });

    it('does not write a feature entry twice when it is itself the requirement', () => {
        const chunks = buildChunks({ systemFeatures: [{ id: 'FR-1', description: 'Only once.' }] }, ieee, { analysisId: 'a' });
        expect(chunks.filter((c) => c.chunkText.includes('Only once.'))).toHaveLength(1);
    });
});

describe('whether a new version can stand in for the earlier memory', () => {
    const urs = getFormatSpec('urs');
    const built = (doc) => replacesEarlierMemory(buildChunks(doc, urs, { analysisId: 'a' }));

    it('cannot when it holds nothing, or only what describes the document', () => {
        expect(built({})).toBe(false);
        expect(built({ projectTitle: 'Stock', title: 'URS', version: '2', revisionHistory: [{ version: '2', description: 'Draft' }] })).toBe(false);
    });

    it('can as soon as there is content', () => {
        expect(built({ projectTitle: 'Stock', intendedUse: 'Used by pickers.' })).toBe(true);
        expect(built({ userNeeds: [{ id: 'URS-001', description: 'Scan.' }] })).toBe(true);
    });
});
