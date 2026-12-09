import { describe, it, expect } from '@jest/globals';

const { numberWordsToDigits, extractBriefFacts, findUnsupportedTargets, briefIsUsable } =
    await import('../../src/utils/briefSupport.js');

const BRIEF = `Members book rooms for at most 2 hours and can hold at most 2 future bookings. Bookings open 14 days ahead.
Cancel up to 1 hour before. If nobody checks in within 15 minutes the room is released. Three no-shows in 30 days
blocks the member for 2 weeks. Members under 16 need consent. Priority up to 48 hours before the slot. A reminder
24 hours before. History is deleted after 12 months. Peak load is about 300 people. Meets WCAG 2.2 AA.`;

describe('numberWordsToDigits', () => {
    it('turns number words into digits, including compounds', () => {
        expect(numberWordsToDigits('fourteen days')).toBe('14 days');
        expect(numberWordsToDigits('forty-eight hours')).toBe('48 hours');
        expect(numberWordsToDigits('twenty four hours')).toBe('24 hours');
        expect(numberWordsToDigits('under sixteen')).toBe('under 16');
        expect(numberWordsToDigits('three no-shows')).toBe('3 no-shows');
    });

    it('leaves text without number words alone and tolerates non-strings', () => {
        expect(numberWordsToDigits('The system shall log errors.')).toBe('The system shall log errors.');
        expect(numberWordsToDigits(undefined)).toBe('');
    });
});

describe('findUnsupportedTargets', () => {
    const facts = extractBriefFacts(BRIEF);

    it('accepts targets that appear in the brief, as digits or as words', () => {
        expect(findUnsupportedTargets('Bookings open fourteen days ahead.', facts)).toEqual([]);
        expect(findUnsupportedTargets('The system shall release the room after 15 minutes without check-in.', facts)).toEqual([]);
        expect(findUnsupportedTargets('Delete history after twelve months.', facts)).toEqual([]);
        expect(findUnsupportedTargets('Support 300 concurrent bookings.', facts)).toEqual([]);
        expect(findUnsupportedTargets('Members under sixteen years old need consent.', facts)).toEqual([]);
    });

    it('accepts the same duration written in another unit', () => {
        expect(findUnsupportedTargets('Bookings open 2 weeks ahead.', facts)).toEqual([]); // 14 days
        expect(findUnsupportedTargets('Block for 14 days.', facts)).toEqual([]); // 2 weeks
        expect(findUnsupportedTargets('Send the reminder 1 day before.', facts)).toEqual([]); // 24 hours
        expect(findUnsupportedTargets('Allow up to 120 minutes.', facts)).toEqual([]); // 2 hours
        expect(findUnsupportedTargets('Keep for 1 year.', facts)).toEqual([]); // 12 months
    });

    it('flags targets the brief never states', () => {
        expect(findUnsupportedTargets('The system shall achieve 99.9% availability.', facts)).toEqual(['99.9%']);
        expect(findUnsupportedTargets('Respond within 5 seconds.', facts)).toEqual(['5 seconds']);
        expect(findUnsupportedTargets('Notify the next member within 5 minutes.', facts)).toEqual(['5 minutes']);
        expect(findUnsupportedTargets('Retry after 60 seconds, up to 3 times.', facts)).toEqual(['60 seconds']);
    });

    it('does not let a number that appears with a different unit stand in for the target', () => {
        // The brief has "2 hours" and "30 days", but nobody asked for 2 seconds or 30 minutes.
        expect(findUnsupportedTargets('Respond within 2 seconds.', facts)).toEqual(['2 seconds']);
        expect(findUnsupportedTargets('Cancel within 30 minutes.', facts)).toEqual(['30 minutes']);
        // 50% is not 15 minutes either.
        expect(findUnsupportedTargets('At least 15% of rooms.', facts)).toEqual(['15%']);
    });

    it('accepts a target marked as an assumption or TBD, per sentence', () => {
        expect(findUnsupportedTargets('Availability target of 99.9% (assumption, confirm with stakeholder).', facts)).toEqual([]);
        expect(findUnsupportedTargets('Response time TBD, proposed default 2 seconds.', facts)).toEqual([]);
        // The marker covers its own sentence only.
        expect(findUnsupportedTargets('The target is TBD. Respond within 5 seconds.', facts)).toEqual(['5 seconds']);
    });

    it('ignores numbers without a unit: identifiers, section numbers and standard names', () => {
        expect(findUnsupportedTargets('Conform to WCAG 2.2 AA with a 4.5:1 contrast ratio. See section 4.3 and FR-12.', facts)).toEqual([]);
    });

    it('lists each target once, and tolerates empty or odd input', () => {
        expect(findUnsupportedTargets('Within 5 seconds, and again within 5 seconds.', facts)).toEqual(['5 seconds']);
        expect(findUnsupportedTargets('', facts)).toEqual([]);
        expect(findUnsupportedTargets(null, facts)).toEqual([]);
        expect(findUnsupportedTargets('Within 5 seconds.', null)).toEqual([]);
    });
});

describe('briefIsUsable', () => {
    it('needs enough text for the comparison to mean something', () => {
        expect(briefIsUsable(BRIEF)).toBe(true);
        expect(briefIsUsable('login page')).toBe(false);
        expect(briefIsUsable('')).toBe(false);
        expect(briefIsUsable(undefined)).toBe(false);
    });
});
