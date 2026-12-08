import { jest, describe, it, expect } from '@jest/globals';

const construct = jest.fn();

jest.unstable_mockModule('pg', () => ({ Pool: class {} }));
jest.unstable_mockModule('@prisma/adapter-pg', () => ({ PrismaPg: class {} }));
jest.unstable_mockModule('../../src/generated/prisma/index.js', () => ({
    PrismaClient: class { constructor(options) { construct(options); } }
}));

await import('../../src/config/prisma.js');

describe('interactive transaction budget', () => {
    it('gives concurrent writers more than the 5s/2s library defaults', () => {
        const { transactionOptions } = construct.mock.calls[0][0];
        expect(transactionOptions.timeout).toBeGreaterThanOrEqual(20_000);
        expect(transactionOptions.maxWait).toBeGreaterThanOrEqual(10_000);
    });
});
