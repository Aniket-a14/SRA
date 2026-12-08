import { jest, describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import crypto from 'crypto';

/**
 * Suite creation against a real, migrated Postgres. A mocked client accepted a built-in
 * blueprint id that the real foreign key rejects, so no suite could be created at all.
 *
 * Opt-in, and local only (same database setup as org_account_deletion_db.test.js). Run the two
 * with --runInBand: that file truncates every user between its cases.
 *   ORG_PURGE_TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:55433/postgres <jest command> --runInBand _db.test
 */
const url = process.env.ORG_PURGE_TEST_DB_URL;
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
    throw new Error('ORG_PURGE_TEST_DB_URL must point at a throwaway local database');
}

let prisma = null;
let pool = null;
if (url) {
    const { Pool } = (await import('pg')).default;
    const { PrismaPg } = await import('@prisma/adapter-pg');
    const { PrismaClient } = await import('../../src/generated/prisma/index.js');
    pool = new Pool({ connectionString: url });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
}

// Never the application client: that one reads DATABASE_URL.
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: prisma || {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: jest.fn(() => null) }));

const { createSuite, generateSuiteNode, getSuite } = await import('../../src/services/suiteService.js');

const dbSuite = url ? describe : describe.skip;

dbSuite('document suites on a real database', () => {
    let user;

    beforeAll(async () => {
        user = await prisma.user.create({ data: { email: `suite-${crypto.randomUUID()}@test.local` } });
    });

    afterAll(async () => {
        await prisma.$disconnect();
        await pool.end();
    });

    it('creates a suite from the default built-in blueprint and drafts its first two documents', async () => {
        const suite = await createSuite(user.id, { name: 'V-Model', systemBrief: 'A bioreactor control system.' });
        expect(suite.blueprintId).toBeNull();
        expect(suite.nodesJson.blueprintSlug).toBe('gamp5-validation');

        await generateSuiteNode(user.id, suite.id, 'urs');
        await generateSuiteNode(user.id, suite.id, 'frs');
        const stored = await getSuite(user.id, suite.id);
        expect(stored.analyses).toHaveLength(2);
    });

    it('keeps the foreign key for a blueprint stored in the database', async () => {
        const org = await prisma.organization.create({
            data: {
                name: 'Acme',
                slug: `acme-${crypto.randomUUID()}`,
                ownerId: user.id,
                members: { create: [{ userId: user.id, role: 'OWNER' }] }
            }
        });
        const blueprint = await prisma.documentSuiteBlueprint.create({
            data: {
                organizationId: org.id,
                name: 'Short chain',
                slug: `short-${crypto.randomUUID()}`,
                nodesJson: [{ slotKey: 'urs', title: 'URS', category: 'URS', templateId: 'urs' }]
            }
        });
        const suite = await createSuite(user.id, { name: 'Custom', blueprintId: blueprint.id, organizationId: org.id });
        expect(suite.blueprintId).toBe(blueprint.id);
        // The suite list prints this: a slug, never the raw row id.
        expect(suite.nodesJson.blueprintSlug).toBe(blueprint.slug);
    });
});
