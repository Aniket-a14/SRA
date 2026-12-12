/**
 * Remove contact details and ID numbers from a COPY of a document before it is indexed.
 *
 * Only what has a recognisable shape is removed. Names are left as written: telling a name from a
 * product, role or company name is guesswork, and guessing deleted words out of requirements
 * ("Jenkins", "Aurora") while still missing people. Users are told to check their documents.
 *
 * Also here: reading the stored form of a brief, and keeping a statement that mentions a person out
 * of the shared pool.
 *
 * To extend: add a line to PATTERNS or PII_FIELDS.
 */
import { isIPv6 } from 'node:net';
import logger from '../../config/logger.js';

// ---------------------------------------------------------------- data: identifiers

const digitsOf = (s) => s.replace(/\D/g, '');
const digitsBetween = (min, max) => (s) => { const n = digitsOf(s).length; return n >= min && n <= max; };

const CARD_ISSUERS = /^(?:4(?:\d{12}|\d{15}|\d{18})|(?:5[1-5]|2[2-7])\d{14}|3[47]\d{13}|3(?:0[0-5]|[68]\d)\d{11}|35\d{14}|(?:6\d|50|8[12])\d{14}(?:\d{3})?)$/;

const isCard = (s) => {
    const d = digitsOf(s);
    if (!CARD_ISSUERS.test(d)) return false;
    let sum = 0;
    for (let i = 0; i < d.length; i++) {
        let n = Number(d[d.length - 1 - i]);
        if (i % 2 === 1) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
        sum += n;
    }
    return sum % 10 === 0;
};

/** The last digit of an Aadhaar number is a Verhoeff check digit; most other 12 digit codes fail it. */
const VERHOEFF_D = ['0123456789', '1234067895', '2340178956', '3401289567', '4012395678', '5987604321', '6598710432', '7659821043', '8765932104', '9876543210'];
const VERHOEFF_P = ['0123456789', '1576283094', '5803796142', '8916043527', '9453126870', '4286573901', '2793806415', '7046913258'];
const hasVerhoeffDigit = (s) => [...digitsOf(s)].reverse()
    .reduce((check, digit, i) => Number(VERHOEFF_D[check][Number(VERHOEFF_P[i % 8][Number(digit)])]), 0) === 0;

const PHONE_CUE = /\b(?:phone|mobile|telephone|tel|fax|whatsapp|helpline|hotline|contact|call us|reach (?:me|us|him|her|them))(?:\s{0,2}(?:no\.?|number|on|at|is))?\s{0,2}[:#=-]?\s{0,2}$/i;
const IP_CUE = /\b(?:ip(?:v4)?s?(?: address(?:es)?)?|address(?:es)?|host|server|dns|gateway|(?:white|black|allow|deny|block)[ -]?list(?:ed)?)\s{0,2}(?:is\s)?[:=#-]?\s{0,2}$/i;
/** A bare ten digit number followed by one of these counts something. */
const UNIT_CUE = /^\s{0,2}(?:bytes?|bits?|[kmgt]i?b\b|records?|rows?|requests?|users?|events?|items?|units?|entries|messages|transactions|tokens?|documents?|files?|ms\b|seconds?)/i;
const VERSION_CUE = /(?:\b(?:v|ver|version|release|build|section|clause|chapter|oid|tools|firmware|driver|kernel|requirement|req|para|paragraph|figure|table|see|defined in|chrome|browser|net|java|python|node)\.?|§)\s{0,2}$/i;
const PORT_CUE = /\b(?:ports?|codes?)\s{0,2}[:=]?\s{0,2}$/i;
const QUAD = /(?<![\w.-])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\w|\.\d)/g;
const isReservedIp = (m) => /^(?:0\.0\.0\.0|127\.0\.0\.1|255\.)/.test(m);

/**
 * Applied in order. `after`: text just before the match must match. `notAfter`: must not.
 * Every quantifier is bounded so no input can make a pattern backtrack badly.
 */
const PATTERNS = [
    { type: 'email', re: /(?<![\p{L}\p{N}._%+-])(?:[\p{L}\p{N}._%+-]{0,40}\p{L}['’](?=\p{L}))?[\p{L}\p{N}._%+-]{1,64}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,24}/gu,
        valid: (m) => !/^git@|\.(?:png|jpe?g|gif|svg|webp)$/i.test(m) },
    // "jsmith [at] acme [dot] com"
    { type: 'email', re: /(?<![\w.+-])[\w.+-]{1,64}\s?[[(]at[\])]\s?[\w-]{1,63}(?:\s?[[(]dot[\])]\s?[\w-]{2,24}){1,4}/gi },
    // UPI handles look like addresses but have no domain ending.
    { type: 'personal', re: /(?<![\w.-])[\w.-]{2,64}@(?:ok(?:axis|icici|sbi|hdfcbank)|ybl|ibl|axl|apl|paytm|upi)(?![\w.-])/g },
    { type: 'personal', re: /linkedin\.com\/in\/[\w%-]{2,100}/gi },
    { type: 'personal', re: /(?<![\w-])[A-Z]\d{7}(?![\w-])/g, after: /\bpassport(?: (?:no\.?|number))?\s{0,2}(?:is\s)?[:#=-]?\s{0,2}$/i },
    { type: 'personal', re: /\d{1,4}[-/. ](?:\d{1,2}|[A-Z][a-z]{2,8})[-/. ]\d{2,4}/g,
        after: /\b(?:date of birth|d\.?o\.?b\.?)\s{0,2}(?:is\s)?[:=-]?\s{0,2}$/i },
    { type: 'personal', re: /(?<![\w-])\d{9,18}(?![\w-])/g,
        after: /\b(?:account|a\/c|acct)\.?(?: (?:no\.?|number))?\s{0,2}(?:is\s)?[:#=-]?\s{0,2}$/i },
    { type: 'personal', re: /(?<![\w-])[A-Z]{0,6}[-/]?\d{3,12}(?![\w-])/g,
        after: /\bemployee (?:id|no\.?|number|code)\s{0,2}(?:is\s)?[:#=-]?\s{0,2}$/i },
    { type: 'card', re: /(?<![\w.-])\d(?:[ -]?\d){12,18}(?!\w|\.\d)/g, valid: isCard },
    { type: 'nationalId', re: /(?<![\w-])[A-Z]{5}\d{4}[A-Z](?![\w-])/g }, // Indian PAN
    { type: 'nationalId', re: /(?<![\w-])(?!000)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\w-])/g }, // US SSN
    { type: 'nationalId', re: /(?<![\w-])\d{3}[ -]?\d{2}[ -]?\d{4}(?![\w-])/g,
        after: /\b(?:ssn|social security(?: (?:no\.?|number))?)\s{0,2}(?:is\s{1,2})?[:#=-]?\s{0,2}$/i },
    { type: 'nationalId', re: /(?<![\w-]|\d )[2-9]\d{3}([ -])\d{4}\1\d{4}(?![\w-]| \d)/g, // Indian Aadhaar
        notAfter: PORT_CUE, valid: (m) => hasVerhoeffDigit(m) && !m.split(/[ -]/).every((g) => /^(?:19|20)\d\d$/.test(g)) },
    { type: 'nationalId', re: /(?<![\w-])\d{4}[ -]?\d{4}[ -]?\d{4}(?![\w-])/g,
        after: /\b(?:aadhaa?r|uidai)(?: (?:card|no\.?|number))?\s{0,2}(?:is\s{1,2})?[:#=-]?\s{0,2}$/i },
    { type: 'nationalId', re: /(?<![\w-])[A-CEGHJ-PR-TW-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D](?![\w-])/gi }, // UK NINO
    { type: 'nationalId', re: /(?<![\w-])[STFGM]\d{7}[A-Z](?![\w-])/g }, // Singapore NRIC
    { type: 'nationalId', re: /(?<![\w.-])\d{3}\.\d{3}\.\d{3}-\d{2}(?![\w-])/g }, // Brazilian CPF
    { type: 'nationalId', re: /(?<![\w-])784-?\d{4}-?\d{7}-?\d(?![\w-])/g }, // Emirates ID
    { type: 'nationalId', re: /(?<![\w-])\d{3}[ -]?\d{3}[ -]?\d{3}(?![\w-])/g, // Canadian SIN
        after: /\b(?:SIN|social insurance(?: (?:no\.?|number))?)\s{0,2}(?:is\s)?[:#=-]?\s{0,2}$/ },
    // A dotted quad is as often a version or a section number as an address. Those are written with
    // small numbers, so a quad is an address when it is in a private network, has a part above 31,
    // or the text says so.
    { type: 'ip', re: /(?<![\w.-])(?:10(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}|(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){2})(?!\w|\.\d)/g,
        notAfter: VERSION_CUE, valid: (m) => !/\.0\.0$/.test(m) },
    { type: 'ip', re: QUAD, notAfter: VERSION_CUE,
        valid: (m) => !isReservedIp(m) && !/\.0\.0$/.test(m) && m.split('.').some((part) => Number(part) > 31) },
    { type: 'ip', re: QUAD, after: IP_CUE, valid: (m) => !isReservedIp(m) },
    { type: 'ip', re: /(?<![\w:.])(?=[0-9a-f]{0,4}:)[0-9a-f:]{3,39}(?![\w:])/gi,
        valid: (m) => isIPv6(m) && /\d/.test(m) && m !== '::1' },
    // Phones: +international, (NNN) NNN-NNNN, NNN-NNN-NNNN, 0-trunk, Indian 5+5, then anything after a cue.
    { type: 'phone', re: /(?<![\w+])\+\d[\d ().-]{5,22}\d(?!\w)/g, valid: digitsBetween(8, 15), notBefore: UNIT_CUE },
    { type: 'phone', re: /(?<![\w.-])1800[ -]?\d{3}[ -]?\d{4}(?![\w-])/g }, // Indian toll-free
    { type: 'phone', re: /(?<![\w.-])(?:1[ .-])?\(\d{3}\) ?\d{3}[ .-]\d{4}(?![\w-])/g },
    { type: 'phone', re: /(?<![\w.-])(?:1[ .-])?\d{3}([ .-])\d{3}\1\d{4}(?![\w-]|\.\d)/g },
    { type: 'phone', re: /(?<![\w.+-])0\d{2,4}[ -](?:\d{6,8}|\d{3,4}[ -]\d{3,4})(?![\w-])/g, valid: digitsBetween(10, 11) },
    { type: 'phone', re: /(?<![\w.+-])\(0\d{1,4}\)[ -]?\d{3,4}[ -]?\d{3,4}(?![\w-])/g, valid: digitsBetween(9, 11) },
    { type: 'phone', re: /(?<![\w.+-])[6-9]\d{4} \d{5}(?![\w-]| \d)/g },
    // With a hyphen, a rising pair ("60000-65535") is a range.
    { type: 'phone', re: /(?<![\w.+-])[6-9]\d{4}-\d{5}(?![\w-])/g, valid: (m) => Number(m.slice(6)) < Number(m.slice(0, 5)) },
    // French and Swiss groupings.
    { type: 'phone', re: /(?<![\w.+-])0\d(?: \d\d){4}(?![\w-]| \d)/g },
    { type: 'phone', re: /(?<![\w.+-])0\d\d \d{3} \d\d \d\d(?![\w-]| \d)/g },
    // A bare Indian mobile number. Round figures and labelled identifiers are not phones.
    { type: 'phone', re: /(?<![\w.+-])[6-9]\d{9}(?![\w-]|\.\d)/g, valid: (m) => !/0{5,}$/.test(m),
        notAfter: /\b(?:ids?|range|from|between|\d{10} {0,2}(?:to|through)|no\.? of|number of|up to|than|over|under|max|maximum|limit|isbn|order|sku|code)\s{0,2}[:#=]?\s{0,2}$/i,
        notBefore: UNIT_CUE },
    { type: 'phone', re: /(?<![\w.+-])\(?\d[\d ().-]{5,18}\d(?![\w%])/g, after: PHONE_CUE,
        valid: (m) => digitsBetween(7, 15)(m) && !/^\d{4}-\d\d-\d\d|^(?:19|20)\d\d ?- ?(?:19|20)\d\d$/.test(m) },
];

// ---------------------------------------------------------------- data: fields

/** Fields whose whole value is an identifier, however it is formatted. Needs 6+ digits to count. */
const PII_FIELDS = [
    { type: 'phone', field: /^(?:(?:contact|home|work) )?(?:phone|mobile|telephone|fax|whatsapp)(?: (?:no|number))?$/ },
    { type: 'nationalId', field: /^(?:ssn|aadhaa?r|pan|national id|passport)(?: (?:no|number))?$/ },
    { type: 'personal', field: /^(?:dob|date of birth|(?:bank )?account (?:no|number))$/ },
];

// ---------------------------------------------------------------- text helpers

const keyWords = (key) => String(key).slice(0, 80)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(' ');

const applyPatterns = (text, counts) => PATTERNS.reduce((out, { type, re, valid, after, notAfter, notBefore }) => (
    out.replace(re, (match, ...rest) => {
        const offset = rest[rest.length - 2];
        const whole = rest[rest.length - 1];
        const before = after || notAfter ? whole.slice(Math.max(0, offset - 40), offset) : '';
        if ((after && !after.test(before)) || (notAfter && notAfter.test(before)) || (valid && !valid(match))) return match;
        if (notBefore && notBefore.test(whole.slice(offset + match.length, offset + match.length + 20))) return match;
        counts[type] += 1;
        return `[${type}]`;
    })
), text);

// ---------------------------------------------------------------- document traversal

const newCounts = () => ({ email: 0, phone: 0, card: 0, ip: 0, nationalId: 0, personal: 0 });
// Every object is walked, whatever its prototype: one that is skipped would be indexed unredacted.
const isContainer = (value) => value !== null && typeof value === 'object';
const piiType = (key) => PII_FIELDS.find((p) => p.field.test(keyWords(key)))?.type ?? null;

/**
 * Copy a JSON value, passing every leaf through `onLeaf` and every object key through `onKey`
 * (a responsibility map is often keyed by people). Iterative, so depth cannot overflow.
 */
const mapLeaves = (root, onLeaf, onKey) => {
    if (!isContainer(root)) return onLeaf(root, null);
    const emptyLike = (v) => (Array.isArray(v) ? new Array(v.length) : {});
    const result = emptyLike(root);
    const copies = new Map([[root, result]]);
    const stack = [[root, result, null]];
    while (stack.length) {
        const [source, target, pii] = stack.pop();
        for (const key of Object.keys(source)) {
            const value = source[key];
            // Items of a list are what the list's own field says they are.
            const next = Array.isArray(source) ? pii : piiType(key);
            let copy;
            if (!isContainer(value)) copy = onLeaf(value, next);
            else if (copies.has(value)) copy = copies.get(value);
            else {
                copy = emptyLike(value);
                copies.set(value, copy);
                stack.push([value, copy, next]);
            }
            const redactedKey = Array.isArray(source) ? key : onKey(key);
            let name = redactedKey;
            // Two redacted keys must not overwrite each other.
            for (let n = 2; name !== key && Object.hasOwn(target, name); n++) name = `${redactedKey} ${n}`;
            // defineProperty so a "__proto__" key from JSON.parse stays an ordinary key.
            Object.defineProperty(target, name, { value: copy, enumerable: true, writable: true, configurable: true });
        }
    }
    return result;
};

/**
 * The brief as a person wrote it. The web app stores it as a JSON list of single words, and drafts as
 * the structured form: a phone number or "Approved by:" cannot be seen through either.
 *
 * @returns {string|object} text, or the structured form as an object so its field names are read
 */
export function readBrief(stored) {
    const text = String(stored ?? '').trim();
    if (!/^[[{]/.test(text)) return text;
    try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed.every((word) => typeof word === 'string') ? parsed.join(' ') : text;
        return isContainer(parsed) ? parsed : text;
    } catch {
        return text;
    }
}

/** A (redacted) brief as plain text: the text itself, or every value of the structured form. */
export function briefToText(brief) {
    if (typeof brief === 'string') return brief.trim();
    const values = [];
    JSON.stringify(brief, (_, value) => {
        if (typeof value === 'string' && value) values.push(value);
        return value;
    });
    return values.join('\n');
}

// ---------------------------------------------------------------- names, for the shared pool only

/** Scripts written without spaces, where a name has no word boundary around it. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const PARTICLES = /^(?:van|von|de|da|der|den|la|le|du|del|di|dos|al|bin|ibn|e|y)$/i;
const TITLES = /^(?:mr|mrs|ms|dr|prof|shri|smt)$/i;
const BEFORE = String.raw`(?<![\p{L}\p{M}\p{N}_])`;
const AFTER = String.raw`(?![\p{L}\p{M}\p{N}_])`;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** A curly apostrophe or a line break does not make it a different name. */
const fold = (s) => String(s).replace(/['’‘ʼ]/g, "'").replace(/\s+/g, ' ').trim();
const titleCase = (w) => w[0].toUpperCase() + w.slice(1).toLowerCase();

/**
 * A test for "does this text mention one of these people": the full name in any case, or any part of
 * it as given or capitalised. It errs towards yes, because yes only keeps a statement private.
 *
 * @param {string[]} names
 * @returns {(text: string) => boolean}
 */
export function personMatcher(names) {
    const full = new Set();
    const parts = new Set();
    const unspaced = [];
    for (const raw of names || []) {
        const name = fold(raw ?? '');
        if (!name) continue;
        if (UNSPACED.test(name)) {
            unspaced.push(name);
            continue;
        }
        if (name.includes(' ')) full.add(escapeRe(name));
        for (const word of name.match(/[\p{L}\p{M}'-]+/gu) || []) {
            if (word.length < 2 || TITLES.test(word) || PARTICLES.test(word)) continue;
            for (const form of [word, titleCase(word), word.toUpperCase()]) parts.add(escapeRe(form));
        }
    }
    const tests = [[full, 'iu'], [parts, 'u']]
        .filter(([set]) => set.size)
        .map(([set, flags]) => new RegExp(`${BEFORE}(?:${[...set].join('|')})${AFTER}`, flags));
    return (text) => {
        const read = fold(text);
        return unspaced.some((name) => read.includes(name)) || tests.some((re) => re.test(read));
    };
}

// ---------------------------------------------------------------- removal

function redact(doc) {
    const counts = newCounts();
    const clean = (text) => applyPatterns(text, counts);
    const redacted = mapLeaves(doc, (value, pii) => {
        if (pii && (typeof value === 'string' || typeof value === 'number') && digitsOf(String(value).slice(0, 40)).length >= 6) {
            counts[pii] += 1;
            return `[${pii}]`;
        }
        return typeof value === 'string' ? clean(value) : value;
    }, clean);
    return { doc: redacted, counts };
}

/**
 * Fails closed: if anything goes wrong, nothing is returned to index. The caller then writes no
 * chunks, which also keeps the chunks of the previous version.
 *
 * @param {*} doc the document JSON; never mutated
 * @returns {{doc: *, counts: {email:number, phone:number, card:number, ip:number, nationalId:number, personal:number}, failed?: true}}
 */
export function redactPersonalData(doc) {
    try {
        return redact(doc);
    } catch (error) {
        logger.error({ msg: 'Personal data removal failed; document will not be indexed', error: error.message });
        return { doc: {}, counts: newCounts(), failed: true };
    }
}
