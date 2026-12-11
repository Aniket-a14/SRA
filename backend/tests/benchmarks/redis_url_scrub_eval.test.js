import { describe, expect, it } from '@jest/globals';
import { scrubRedisUrl } from '../../src/utils/redisErrors.js';

/**
 * Generalization eval for scrubRedisUrl (Linear ANI-5, follow-up to #236).
 *
 * The regression test pins the inputs reviewers found by hand. This replays a generated corpus
 * instead: 600 Redis URLs whose passwords mix random text with every separator a misconfigured
 * REDIS_URL can hold unencoded (`/ @ ? # : % & + = !`), and 300 URLs with no credentials whose
 * query or fragment carries an `@`. The corpus is seeded, so a run is reproducible.
 *
 * Pass threshold, both 100%:
 * - no piece of any password survives scrubbing, and the host after it is kept;
 * - every URL without credentials comes back unchanged.
 *
 * One case keeps the password hidden but not the host: credentials followed by a query that
 * itself holds an `@` (`redis://u:p@host/0?next=user@other`). Text alone cannot tell that apart
 * from a password reading `p@host/0?next=user`, so the scrubber masks up to the last `@`. That is
 * the safe side, and the eval only checks the password there.
 */
const PASSWORDS = 600;
const NO_CREDENTIALS = 300;
const SEPARATORS = ['/', '@', '?', '#', ':', '%', '&', '+', '=', '!'];
const HOSTS = ['eu1.upstash.io', 'cache', 'redis.internal', '10.0.0.7', 'sra-redis.example.com'];
const CONTEXTS = [
    (url) => url,
    (url) => `connect ECONNREFUSED ${url}`,
    (url) => `[ioredis] Unhandled error event: ${url} (retrying in 50ms)`,
    (url) => `Invalid URL: ${url}`
];

/** mulberry32: a small, fixed-seed PRNG so the corpus is the same on every run. */
function prng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const rand = prng(20261211);
const pick = (list) => list[Math.floor(rand() * list.length)];
const word = () => `q${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')}`;
const TAILS = ['', ':6379', ':6380/0', '/2', ':6379?family=6', ':6379/0?next=user@other'];

function credentialCase(i) {
    const pieces = Array.from({ length: 2 + Math.floor(rand() * 3) }, word);
    let password = pieces[0];
    for (const piece of pieces.slice(1)) password += pick(SEPARATORS) + piece;
    const user = pick(['default', '', 'sra-app']);
    const host = pick(HOSTS);
    const tail = pick(TAILS);
    const url = `${pick(['redis', 'rediss'])}://${user}:${password}@${host}${tail}`;
    return { i, pieces, host, hostKnowable: !tail.includes('@'), text: pick(CONTEXTS)(url) };
}

function noCredentialCase(i) {
    const host = pick(HOSTS);
    const db = pick(['', '/0', '/3']);
    const extra = pick([`?next=${word()}@${word()}`, `#${word()}@${word()}`, `?a=${word()}#${word()}@${word()}`]);
    return { i, text: pick(CONTEXTS)(`redis://${host}${db}${extra}`) };
}

const credentialCorpus = Array.from({ length: PASSWORDS }, (_, i) => credentialCase(i));
const noCredentialCorpus = Array.from({ length: NO_CREDENTIALS }, (_, i) => noCredentialCase(i));

describe('scrubRedisUrl generalization eval', () => {
    it(`leaves no piece of any of ${PASSWORDS} generated passwords and keeps the host`, () => {
        const leaks = credentialCorpus.filter(({ pieces, host, hostKnowable, text }) => {
            const out = scrubRedisUrl(text);
            if (pieces.some((piece) => out.includes(piece))) return true;
            return hostKnowable && !out.includes(`[Redacted]@${host}`);
        });
        expect(leaks.map(({ text }) => text)).toEqual([]);
    });

    it(`returns all ${NO_CREDENTIALS} URLs without credentials unchanged`, () => {
        const changed = noCredentialCorpus.filter(({ text }) => scrubRedisUrl(text) !== text);
        expect(changed.map(({ text }) => text)).toEqual([]);
    });
});
