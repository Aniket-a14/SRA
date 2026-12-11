import crypto from 'crypto';
import { consumeExchangeCode, createExchangeCode } from './oauthExchangeService.js';
import { API_KEY_SCOPES, DEFAULT_API_KEY_SCOPES, createApiKey } from './apiKeyService.js';

/**
 * "Sign in with your browser" for the command line.
 *
 * The CLI cannot hold a Google or GitHub password, and some accounts have none. So the person
 * signs in on the website as usual and approves the CLI there; the CLI receives an API key and
 * nothing else. This is the loopback redirect flow native apps use (RFC 8252) with PKCE (RFC 7636):
 *
 *   1. The CLI makes a random `verifier`, sends only its hash, the `challenge`, to the website,
 *      and listens on 127.0.0.1.
 *   2. The signed-in person approves. The website calls issueCliAuthCode, which parks the request
 *      behind a one-time code (the same store the OAuth sign-in uses: Redis, or a sealed token
 *      when Redis is absent) and sends the browser back to the CLI's local port with that code.
 *   3. The CLI sends code + verifier to redeemCliAuthCode. The key is created only now, and only
 *      if the verifier hashes to the challenge, so a code taken off the local port by another
 *      process is useless without the verifier, which never leaves the CLI.
 *
 * An approval nobody redeems creates no key.
 */

export const CLI_LOGIN_KIND = 'cli-login';
export const CLI_KEY_DEFAULT_DAYS = 90;
export const CLI_KEY_MAX_DAYS = 365;

/** base64url(sha256(verifier)), as the CLI computes it. */
export const challengeFor = (verifier) =>
    crypto.createHash('sha256').update(verifier).digest('base64url');

const invalidCode = () => {
    const error = new Error('This sign-in link has expired or was already used. Run `sra auth login` again.');
    error.statusCode = 400;
    return error;
};

/**
 * Park an approved CLI sign-in behind a one-time code.
 *
 * @param {{ userId: string, challenge: string, name: string, scopes?: string[], expiresInDays?: number }} request
 * @returns {Promise<string>} the code the browser hands to the CLI
 */
export async function issueCliAuthCode({ userId, challenge, name, scopes, expiresInDays }) {
    const granted = Array.isArray(scopes) ? scopes.filter((s) => API_KEY_SCOPES.includes(s)) : [];
    return createExchangeCode({
        kind: CLI_LOGIN_KIND,
        userId,
        challenge,
        name,
        scopes: granted.length > 0 ? [...new Set(granted)] : DEFAULT_API_KEY_SCOPES,
        expiresInDays: Math.min(Math.max(Math.floor(expiresInDays) || CLI_KEY_DEFAULT_DAYS, 1), CLI_KEY_MAX_DAYS)
    });
}

/**
 * Turn a one-time code and its verifier into an API key.
 * The code is spent by the first attempt, right or wrong.
 *
 * @param {{ code: string, verifier: string }} request
 */
export async function redeemCliAuthCode({ code, verifier }) {
    const payload = await consumeExchangeCode(code);
    if (!payload || payload.kind !== CLI_LOGIN_KIND) throw invalidCode();

    const expected = Buffer.from(String(payload.challenge));
    const actual = Buffer.from(challengeFor(verifier));
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) throw invalidCode();

    return createApiKey(payload.userId, payload.name, payload.expiresInDays, payload.scopes);
}
