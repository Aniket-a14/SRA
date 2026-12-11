import { jest, describe, it, expect } from '@jest/globals';

/**
 * An OAuth exchange code is single-use. With Redis it must be read and deleted in one step:
 * GET then DEL let two requests carrying the same code both read it before either deleted it.
 */

const store = new Map();
const fakeRedis = {
    set: jest.fn(async (key, value) => { store.set(key, value); return 'OK'; }),
    getdel: jest.fn(async (key) => {
        const value = store.has(key) ? store.get(key) : null;
        store.delete(key);
        return value;
    }),
    get: jest.fn(async (key) => (store.has(key) ? store.get(key) : null)),
    del: jest.fn(async (key) => (store.delete(key) ? 1 : 0))
};

jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => fakeRedis }));

const { createExchangeCode, consumeExchangeCode } = await import('../../src/services/auth/oauthExchangeService.js');

describe('consumeExchangeCode with Redis', () => {
    it('hands the payload to only one of two simultaneous consumers', async () => {
        const code = await createExchangeCode({ token: 'jwt', refreshToken: 'rt' });

        const results = await Promise.all([consumeExchangeCode(code), consumeExchangeCode(code)]);

        expect(results.filter(Boolean)).toEqual([{ token: 'jwt', refreshToken: 'rt' }]);
        expect(fakeRedis.getdel).toHaveBeenCalledTimes(2);
        expect(fakeRedis.get).not.toHaveBeenCalled();
    });
});
