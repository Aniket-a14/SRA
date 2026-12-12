import { describe, expect, it } from '@jest/globals';
import {
    extractRequirementIds,
    followRequirementLinks,
    MAX_LINKED_ROWS,
    MAX_NAMED_REQUIREMENT_IDS
} from '../../src/services/knowledge/requirementLinks.js';
import { buildChunks } from '../../src/services/knowledge/chunkBuilder.js';
import { deterministicReqId } from '../../src/contracts/requirements.js';
import { getFormatSpec } from '../../src/formats/index.js';

const row = (reqId, upstreamIds = [], extra = {}) => ({ id: `${reqId}${extra.suffix || ''}`, reqId, upstreamIds, kind: 'requirement', lineage: reqId.split('-')[0], ...extra });
const chain = [row('URS-1'), row('URS-2'), row('FRS-1', ['URS-1']), row('DS-1', ['FRS-1']), row('TP-1', ['DS-1']), row('FRS-2', ['URS-2'])];

describe('extractRequirementIds', () => {
    it('reads each named ID once, in order, up to a limit', () => {
        expect(extractRequirementIds('Change URS-014 and FR-A-7.2, then URS-014 again.')).toEqual(['URS-014', 'FR-A-7.2']);
        expect(extractRequirementIds('nothing to see')).toEqual([]);
        expect(extractRequirementIds(undefined)).toEqual([]);
        const many = Array.from({ length: MAX_NAMED_REQUIREMENT_IDS + 20 }, (_, i) => `URS-${i}`).join(' ');
        expect(extractRequirementIds(many)).toHaveLength(MAX_NAMED_REQUIREMENT_IDS);
    });
});

describe('followRequirementLinks', () => {
    it('finds dependents two steps down and no further', () => {
        expect(followRequirementLinks(chain, ['URS-1'])).toEqual({ named: ['URS-1'], linked: ['FRS-1', 'DS-1'] });
    });

    it('finds what a named row was derived from, two steps up', () => {
        expect(followRequirementLinks(chain, ['DS-1'])).toEqual({ named: ['DS-1'], linked: ['TP-1', 'FRS-1', 'URS-1'] });
    });

    it('takes one row per requirement, the statement over its detail chunk', () => {
        const index = [
            row('URS-1', [], { suffix: '-detail', kind: 'detail' }),
            row('URS-1'),
            row('FRS-1', ['URS-1'])
        ];
        expect(followRequirementLinks(index, ['URS-1']).named).toEqual(['URS-1']);
    });

    it('returns nothing for an unknown ID, and survives loops and bad data', () => {
        expect(followRequirementLinks(chain, ['XX-9'])).toEqual({ named: [], linked: [] });
        const loop = [row('A-1', ['A-2']), row('A-2', ['A-1']), { id: 'x' }, row('A-3', 'not-a-list')];
        expect(followRequirementLinks(loop, ['A-1'])).toEqual({ named: ['A-1'], linked: ['A-2'] });
        expect(followRequirementLinks(undefined, undefined)).toEqual({ named: [], linked: [] });
    });

    it('caps how many linked rows come back', () => {
        const index = [row('URS-1'), ...Array.from({ length: MAX_LINKED_ROWS + 10 }, (_, i) => row(`FRS-${i}`, ['URS-1']))];
        expect(followRequirementLinks(index, ['URS-1']).linked).toHaveLength(MAX_LINKED_ROWS);
    });

    it('returns every part of a long requirement, in document order', () => {
        const index = [
            row('URS-1', [], { suffix: '-part1', version: 2 }),
            row('URS-1', [], { suffix: '-part2', version: 2 }),
            row('FRS-1', ['URS-1'], { suffix: '-part1', version: 1 }),
            row('FRS-1', ['URS-1'], { suffix: '-part2', version: 1 })
        ];

        expect(followRequirementLinks(index, ['URS-1'])).toEqual({
            named: ['URS-1-part1', 'URS-1-part2'], linked: ['FRS-1-part1', 'FRS-1-part2']
        });
    });

    it('reads each document from its newest version only', () => {
        const index = [
            row('URS-1', [], { suffix: '-v2', version: 2 }),
            row('URS-1', [], { suffix: '-v1', version: 1 }),
            row('URS-2', [], { suffix: '-v1', version: 1 })
        ];

        expect(followRequirementLinks(index, ['URS-1', 'URS-2']).named).toEqual(['URS-1-v2']);
    });

    it('still reads a real ID after many technical words that look like one', () => {
        const words = Array.from({ length: 30 }, (_, i) => `EC${i}`).join(' ');

        expect(extractRequirementIds(`${words} then URS-001`)).toContain('URS-001');
    });

    it('finds the hashed IDs SRA generates, which can end in a letter', () => {
        const generated = deterministicReqId('FR', 'Users shall sign in with single sign-on');
        const lettered = 'FR-CEDC511E';

        expect(extractRequirementIds(`Change ${generated}, ${lettered} and NFRSEC-DEBE6DF7-2 today`))
            .toEqual([generated, lettered, 'NFRSEC-DEBE6DF7-2']);
        expect(extractRequirementIds('A well-known, state-of-the-art tool from the UK-EU group')).toEqual([]);
    });

    it('keeps a hashed upstream ID on the stored chunk, so the link can be followed', () => {
        const doc = { formatId: 'ds', designComponents: [{ id: 'DS-001', description: 'One queue per device.', upstreamReqIds: 'FR-CEDC511E' }] };

        const chunks = buildChunks(doc, getFormatSpec('ds'), { analysisId: 'a' });

        expect(chunks.find((chunk) => chunk.metadata.reqId === 'DS-001').metadata.upstreamIds).toEqual(['FR-CEDC511E']);
    });
});
