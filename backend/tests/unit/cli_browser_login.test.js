import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import crypto from 'crypto';

/**
 * "Sign in with your browser" for the CLI: a one-time code, redeemed with a verifier whose hash
 * was fixed when the person approved. These tests pin the properties that make a code taken off
 * the local port useless to anyone but the CLI that asked.
 */

const store = new Map();
const fakeRedis = {
    set: jest.fn(async (key, value) => { store.set(key, value); return 'OK'; }),
    getdel: jest.fn(async (key) => {
        const value = store.has(key) ? store.get(key) : null;
        store.delete(key);
        return value;
    })
};
const createApiKey = jest.fn(async (userId, name, days, scopes) => ({ id: 'key-1', name, scopes, expiresAt: 'later', rawKey: 'sra_live_x', userId, days }));

jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => fakeRedis }));
jest.unstable_mockModule('../../src/services/auth/apiKeyService.js', () => ({
    API_KEY_SCOPES: ['read', 'write', 'admin'],
    DEFAULT_API_KEY_SCOPES: ['read', 'write'],
    createApiKey
}));

const { issueCliAuthCode, redeemCliAuthCode, challengeFor } = await import('../../src/services/auth/cliLoginService.js');
const { createExchangeCode } = await import('../../src/services/auth/oauthExchangeService.js');
const { cliAuthorizeSchema, cliTokenSchema } = await import('../../src/utils/validationSchemas.js');

const VERIFIER = crypto.randomBytes(32).toString('base64url');
const CHALLENGE = challengeFor(VERIFIER);
const request = (extra = {}) => ({ userId: 'user-1', challenge: CHALLENGE, name: 'sra-cli on laptop', ...extra });

beforeEach(() => {
    store.clear();
    createApiKey.mockClear();
});

describe('challenge', () => {
    it('is base64url(sha256(verifier)), 43 characters, as the CLI computes it', () => {
        expect(CHALLENGE).toBe(crypto.createHash('sha256').update(VERIFIER).digest('base64url'));
        expect(CHALLENGE).toHaveLength(43);
    });
});

describe('redeeming a sign-in code', () => {
    it('creates the key for the approving user with the approved name, scopes and lifetime', async () => {
        const code = await issueCliAuthCode(request({ scopes: ['read'], expiresInDays: 30 }));
        const key = await redeemCliAuthCode({ code, verifier: VERIFIER });

        expect(createApiKey).toHaveBeenCalledWith('user-1', 'sra-cli on laptop', 30, ['read']);
        expect(key.rawKey).toBe('sra_live_x');
    });

    it('defaults to read and write for 90 days', async () => {
        const code = await issueCliAuthCode(request());
        await redeemCliAuthCode({ code, verifier: VERIFIER });
        expect(createApiKey).toHaveBeenCalledWith('user-1', 'sra-cli on laptop', 90, ['read', 'write']);
    });

    it('never grants more than the three known scopes, nor a lifetime beyond a year', async () => {
        const code = await issueCliAuthCode(request({ scopes: ['root', 'admin', 'admin'], expiresInDays: 99999 }));
        await redeemCliAuthCode({ code, verifier: VERIFIER });
        expect(createApiKey).toHaveBeenCalledWith('user-1', 'sra-cli on laptop', 365, ['admin']);
    });

    it('refuses a wrong verifier, creates no key, and spends the code', async () => {
        const code = await issueCliAuthCode(request());
        const stolen = crypto.randomBytes(32).toString('base64url');

        await expect(redeemCliAuthCode({ code, verifier: stolen })).rejects.toMatchObject({ statusCode: 400 });
        await expect(redeemCliAuthCode({ code, verifier: VERIFIER })).rejects.toMatchObject({ statusCode: 400 });
        expect(createApiKey).not.toHaveBeenCalled();
    });

    it('is single use: a second redemption with the right verifier fails', async () => {
        const code = await issueCliAuthCode(request());
        await redeemCliAuthCode({ code, verifier: VERIFIER });
        await expect(redeemCliAuthCode({ code, verifier: VERIFIER })).rejects.toMatchObject({ statusCode: 400 });
        expect(createApiKey).toHaveBeenCalledTimes(1);
    });

    it('creates one key even when two requests race for the same code', async () => {
        const code = await issueCliAuthCode(request());
        const results = await Promise.allSettled([
            redeemCliAuthCode({ code, verifier: VERIFIER }),
            redeemCliAuthCode({ code, verifier: VERIFIER })
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(createApiKey).toHaveBeenCalledTimes(1);
    });

    it('refuses an unknown code, and an exchange code that belongs to an OAuth sign-in', async () => {
        await expect(redeemCliAuthCode({ code: 'f'.repeat(64), verifier: VERIFIER })).rejects.toMatchObject({ statusCode: 400 });

        const oauthCode = await createExchangeCode({ token: 'jwt', refreshToken: 'rt' });
        await expect(redeemCliAuthCode({ code: oauthCode, verifier: VERIFIER })).rejects.toMatchObject({ statusCode: 400 });
        expect(createApiKey).not.toHaveBeenCalled();
    });

    it('creates no key for an approval nobody redeems', async () => {
        await issueCliAuthCode(request());
        expect(createApiKey).not.toHaveBeenCalled();
    });
});

describe('request validation', () => {
    const authorize = (body) => cliAuthorizeSchema.safeParse({ body });
    const token = (body) => cliTokenSchema.safeParse({ body });

    it('accepts a well-formed approval and rejects a malformed challenge or unknown scope', () => {
        expect(authorize({ challenge: CHALLENGE, name: 'laptop' }).success).toBe(true);
        expect(authorize({ challenge: 'short', name: 'laptop' }).success).toBe(false);
        expect(authorize({ challenge: CHALLENGE, name: 'laptop', scopes: ['root'] }).success).toBe(false);
        expect(authorize({ challenge: CHALLENGE, name: '   ' }).success).toBe(false);
        expect(authorize({ challenge: CHALLENGE, name: 'laptop', expiresInDays: 366 }).success).toBe(false);
    });

    it('requires a verifier of the PKCE length and alphabet', () => {
        expect(token({ code: 'a'.repeat(32), verifier: VERIFIER }).success).toBe(true);
        expect(token({ code: 'a'.repeat(32), verifier: 'tooshort' }).success).toBe(false);
        expect(token({ code: 'a'.repeat(32), verifier: `${VERIFIER}!` }).success).toBe(false);
    });
});
