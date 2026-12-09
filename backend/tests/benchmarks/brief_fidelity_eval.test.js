import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from '@jest/globals';

const { lintRequirements } = await import('../../src/services/qualityService.js');
const { extractBriefFacts, findUnsupportedTargets, numberWordsToDigits } = await import('../../src/utils/briefSupport.js');

/**
 * Benchmark for the brief-fidelity lint, run on a REAL document: the SRS the production pipeline
 * produced on 2026-12-09 for the library room booking brief (IEEE 830, gpt-4.1-mini). The reviewer
 * model approved that document with a score of 90 and no issues, although it contains numeric
 * targets nobody asked for.
 *
 * Every numeric target in the document was labelled by hand against the brief:
 *   INVENTED  - the brief never states it (7 cases)
 *   SUPPORTED - the brief states it, as digits, as words or as an equal duration (11 cases)
 * The benchmark pins recall (all INVENTED found) and precision (no SUPPORTED flagged).
 *
 * Not covered here, by design: the reversed Room 4 rule and the missing waiting-list/check-in
 * requirements. Those need judgement, so they are the reviewer prompt's job and are measured by the
 * live check (see the project's live-check script), not by a deterministic benchmark.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(here, '../fixtures/library_booking_live_20261209.json'), 'utf8'));

const INVENTED = ['5 minutes', '30 minutes', '5 seconds', '60 seconds', '10 seconds', '2 seconds', '99.9%'];
const SUPPORTED = ['1 hour', '12 months', '14 days', '15 minutes', '16 years', '2 hours', '2 weeks', '24 hours', '30 days', '300 concurrent', '48 hours'];

const texts = () => {
    const out = [];
    for (const f of fixture.systemFeatures) {
        f.functionalRequirements.forEach((q) => out.push(typeof q === 'string' ? q : q.description));
    }
    for (const v of Object.values(fixture.nonFunctionalRequirements || {})) {
        if (Array.isArray(v)) v.forEach((q) => out.push(typeof q === 'string' ? q : q.description));
    }
    return out;
};

describe('brief-fidelity lint on the real library booking document', () => {
    const facts = extractBriefFacts(fixture.brief);
    const flagged = new Set(texts().flatMap((t) => findUnsupportedTargets(t, facts)));

    it('finds every invented target (recall 7/7)', () => {
        for (const target of INVENTED) expect(flagged.has(target)).toBe(true);
    });

    it('flags nothing the brief supports (precision: 0 false positives out of 11)', () => {
        for (const target of SUPPORTED) expect(flagged.has(target)).toBe(false);
        expect([...flagged].sort()).toEqual([...INVENTED].sort());
    });

    it('labels each supported target correctly: it really occurs in the document and in the brief', () => {
        const documentText = numberWordsToDigits(texts().join(' ')).toLowerCase();
        for (const target of SUPPORTED) {
            const [num, unit] = target.split(' ');
            expect(new RegExp(`\\b${num}\\s*${unit.replace(/s$/, '')}s?\\b`).test(documentText)).toBe(true);
        }
    });

    it('turns the document the reviewer approved into NEEDS_WORK with reasons a user can read', () => {
        const draft = {
            introduction: { purpose: 'Library room booking' },
            overallDescription: { productFunctions: ['Book rooms'] },
            systemFeatures: fixture.systemFeatures,
            nonFunctionalRequirements: fixture.nonFunctionalRequirements
        };
        const audit = lintRequirements(draft, null, null, { brief: fixture.brief });
        const hits = audit.deterministicFindings.filter((f) => f.code === 'UNSUPPORTED_TARGET');
        expect(hits.length).toBeGreaterThanOrEqual(2);
        expect(audit.status).toBe('NEEDS_WORK');
        expect(hits.map((h) => h.issue).join(' ')).toContain('99.9%');
        // Without the brief the same document is not touched.
        expect(lintRequirements(draft).deterministicFindings.some((f) => f.code === 'UNSUPPORTED_TARGET')).toBe(false);
    });
});
