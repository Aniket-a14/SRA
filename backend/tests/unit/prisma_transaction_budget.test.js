import { jest, describe, it, expect } from '@jest/globals';

// A plain variable: `clearMocks` would wipe a jest.fn() call made at import time.
let options;

jest.unstable_mockModule('pg', () => ({ Pool: class {} }));
jest.unstable_mockModule('@prisma/adapter-pg', () => ({ PrismaPg: class {} }));
jest.unstable_mockModule('../../src/generated/prisma/index.js', () => ({
    PrismaClient: class { constructor(given) { options = given; } }
}));

await import('../../src/config/prisma.js');

describe('interactive transaction budget', () => {
    it('gives concurrent writers more than the 5s/2s library defaults', () => {
        const { transactionOptions } = options;
        expect(transactionOptions.timeout).toBeGreaterThanOrEqual(20_000);
        expect(transactionOptions.maxWait).toBeGreaterThanOrEqual(10_000);
    });
});
