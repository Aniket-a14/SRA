/**
 * Deterministic check: does a numeric target in the generated document come from the stakeholder
 * brief, or was it invented?
 *
 * A reviewer model reads the brief and the draft together and still tends to wave through targets
 * such as "99.9% availability" or "within 5 seconds" that nobody asked for. Whether a number occurs
 * in the brief is a same-input-same-output question, so it is answered here in code and the model
 * is left with the judgement calls (inverted rules, missing actions).
 *
 * A target counts as supported when its number appears in the brief (as digits or as a number
 * word) or when it is the same duration as a time target in the brief (24 hours = 1 day,
 * 14 days = 2 weeks). A target that is not supported is acceptable only when the sentence says it
 * is an assumption or TBD. Only numbers that carry a unit are examined; bare numbers are too often
 * identifiers, section numbers or standard names (WCAG 2.2, 4.5:1 contrast).
 */

const UNIT_SECONDS = Object.freeze({
    millisecond: 0.001, milliseconds: 0.001, ms: 0.001,
    second: 1, seconds: 1, sec: 1, secs: 1,
    minute: 60, minutes: 60, min: 60, mins: 60,
    hour: 3600, hours: 3600, hr: 3600, hrs: 3600,
    day: 86400, days: 86400,
    week: 604800, weeks: 604800,
    month: 2592000, months: 2592000,
    year: 31536000, years: 31536000
});

const ONES = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
    eighteen: 18, nineteen: 19
};
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

const NUMBER_WORDS_RE = new RegExp(`\\b(${Object.keys(TENS).join('|')})(?:[-\\s](${Object.keys(ONES).slice(1, 10).join('|')}))?\\b|\\b(${Object.keys(ONES).join('|')})\\b|\\bhundred\\b`, 'gi');

const UNIT_ALT = Object.keys(UNIT_SECONDS).sort((a, b) => b.length - a.length).join('|');
// "99.9%", "5 seconds", "300 concurrent", "p95 2 s" style targets: a number, then a unit or %.
const TARGET_RE = new RegExp(`(\\d+(?:[.,]\\d+)*)\\s*(%|percent\\b|${UNIT_ALT}\\b|concurrent\\b)`, 'gi');

const ASSUMPTION_RE = /\b(assum(?:e|ed|es|ing|ption|ptions)|tbd|tbc|to be (?:confirmed|determined|agreed)|confirm(?:ed)? with|placeholder|proposed (?:default|target)|pending (?:confirmation|stakeholder))\b/i;

/** Replace number words with digits so "fourteen days" and "14 days" compare equal. */
export const numberWordsToDigits = (input) => String(input ?? '').replace(NUMBER_WORDS_RE, (match, tens, ones, single) => {
    const lower = match.toLowerCase();
    if (lower === 'hundred') return '100';
    if (single) return String(ONES[single.toLowerCase()]);
    return String(TENS[tens.toLowerCase()] + (ones ? ONES[ones.toLowerCase()] : 0));
});

const normalizeNumber = (raw) => {
    const cleaned = String(raw).replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
    const n = Number(cleaned);
    return Number.isFinite(n) ? String(n) : null;
};

// A month is 30 days here and a year 365, so "12 months" and "1 year" differ by 1.4%. Calendar units
// compare with a small tolerance; everything else compares exactly.
const CALENDAR_UNITS = new Set(['month', 'months', 'year', 'years']);
const CALENDAR_TOLERANCE = 0.02;
const near = (a, b) => Math.abs(a - b) / Math.max(a, b) <= CALENDAR_TOLERANCE;

const durationSeconds = (value, unit) => {
    const factor = UNIT_SECONDS[String(unit).toLowerCase()];
    const n = Number(normalizeNumber(value));
    return factor && Number.isFinite(n) ? Math.round(n * factor * 1000) / 1000 : null;
};

// Units where a stakeholder's bare number ("at most 2 bookings", "under 16") says nothing about the
// target: a response time in seconds or an availability percentage must be stated as such.
const STRICT_UNITS = new Set(['ms', 'millisecond', 'milliseconds', 'second', 'seconds', 'sec', 'secs']);

/** The numbers, durations and percentages the brief itself states. */
export const extractBriefFacts = (brief) => {
    const text = numberWordsToDigits(String(brief ?? ''));
    const numbers = new Set();
    const bareNumbers = new Set();
    const percents = new Set();
    const durations = new Set();
    const calendarDurations = new Set();
    const withUnit = new Set();
    for (const m of text.matchAll(TARGET_RE)) {
        const unit = m[2].toLowerCase();
        const n = normalizeNumber(m[1]);
        if (n === null) continue;
        withUnit.add(m.index);
        if (unit === '%' || unit === 'percent') percents.add(n);
        else if (unit in UNIT_SECONDS) {
            const d = durationSeconds(m[1], unit);
            if (d !== null) {
                durations.add(d);
                if (CALENDAR_UNITS.has(unit)) calendarDurations.add(d);
            }
        }
    }
    for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
        const n = normalizeNumber(m[0]);
        if (n === null) continue;
        numbers.add(n);
        if (!withUnit.has(m.index)) bareNumbers.add(n);
    }
    return { numbers, bareNumbers, percents, durations, calendarDurations };
};

const durationSupported = (d, unit, facts) => {
    if (facts.durations.has(d)) return true;
    if (CALENDAR_UNITS.has(unit)) return [...facts.durations].some((b) => near(d, b));
    return [...facts.calendarDurations].some((b) => near(d, b));
};

/**
 * Numeric targets in `text` that the brief does not support and that the sentence does not mark as
 * an assumption. Returns the matched fragments, e.g. ["99.9%", "5 seconds"].
 */
export const findUnsupportedTargets = (text, facts) => {
    if (typeof text !== 'string' || !text.trim() || !facts) return [];
    const normalized = numberWordsToDigits(text);
    const unsupported = [];
    for (const sentence of normalized.split(/(?<=[.;!?])\s+/)) {
        if (ASSUMPTION_RE.test(sentence)) continue;
        for (const m of sentence.matchAll(TARGET_RE)) {
            const unit = m[2].toLowerCase();
            const n = normalizeNumber(m[1]);
            if (n === null) continue;
            if (unit === '%' || unit === 'percent') {
                if (facts.percents.has(n)) continue;
            } else if (unit === 'concurrent') {
                if (facts.numbers.has(n)) continue;
            } else if (unit in UNIT_SECONDS) {
                const d = durationSeconds(m[1], unit);
                if (d !== null && durationSupported(d, unit, facts)) continue;
                if (!STRICT_UNITS.has(unit) && facts.bareNumbers.has(n)) continue;
            }
            const fragment = `${m[1]}${unit === '%' ? '%' : ` ${m[2]}`}`.trim();
            if (!unsupported.includes(fragment)) unsupported.push(fragment);
        }
    }
    return unsupported;
};

/** True when there is enough brief text for the comparison to mean anything. */
export const briefIsUsable = (brief) => typeof brief === 'string' && brief.trim().length >= 40;
