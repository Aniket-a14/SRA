import { jest, describe, it, expect, beforeAll, beforeEach, afterAll } from '@jest/globals';
import crypto from 'crypto';

/**
 * Account purge against a real, migrated Postgres. Mocks cannot show what a foreign key does,
 * and the bugs here were all foreign keys: a CASCADE that took a whole organization with its
 * owner, and shared work deleted because only team projects were reassigned.
 *
 * Opt-in locally. CI runs it on every backend change in api-collection.yml ("Run database tests"), against a throwaway Postgres service:
 *   docker run -d --name sra-purge-pg -e POSTGRES_PASSWORD=postgres -p 55433:5432 pgvector/pgvector:pg16
 *   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55433/postgres DIRECT_URL=$DATABASE_URL \
 *     pnpm --filter backend exec prisma migrate deploy
 *   ORG_PURGE_TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:55433/postgres <jest command> org_account_deletion_db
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

const { hardDeleteUser, requestAccountDeletion } = await import('../../src/services/auth/accountDeletionService.js');
const { createOrganization, assertNoOpenTrial, transferOrgOwnership } = await import('../../src/services/orgService.js');

const suite = url ? describe : describe.skip;

suite('account purge on a real database', () => {
    const user = (name) => prisma.user.create({ data: { email: `${name}-${crypto.randomUUID()}@test.local`, name } });

    const org = async (owner, others = []) => prisma.organization.create({
        data: {
            name: 'Acme',
            slug: `acme-${crypto.randomUUID()}`,
            ownerId: owner.id,
            members: {
                create: [{ userId: owner.id, role: 'OWNER' }, ...others.map(([u, role]) => ({ userId: u.id, role }))]
            }
        }
    });

    const document = async (author, projectData) => {
        const project = await prisma.project.create({ data: { name: 'P', userId: author.id, ...projectData } });
        const analysis = await prisma.analysis.create({
            data: { userId: author.id, projectId: project.id, inputText: 'x', resultJson: {} }
        });
        await prisma.knowledgeChunk.create({
            data: { userId: author.id, projectId: project.id, sourceAnalysisId: analysis.id, type: 'req', content: {}, hash: crypto.randomUUID(), tags: [] }
        });
        return { project, analysis };
    };

    const survivor = async (analysisId) => ({
        analysis: await prisma.analysis.findUnique({ where: { id: analysisId }, include: { project: true } }),
        chunks: await prisma.knowledgeChunk.findMany({ where: { sourceAnalysisId: analysisId } })
    });

    beforeAll(async () => {
        await prisma.$queryRaw`SELECT 1`;
    });
    beforeEach(async () => {
        await prisma.$executeRawUnsafe('TRUNCATE "User", "organizations", "teams" CASCADE');
    });
    afterAll(async () => {
        await prisma.$disconnect();
        await pool.end();
    });

    it('hands a member\'s organization work to the organization owner', async () => {
        const owner = await user('owner');
        const leaver = await user('leaver');
        const acme = await org(owner, [[leaver, 'MEMBER']]);
        const shared = await document(leaver, { organizationId: acme.id });
        const mine = await document(leaver, {});
        const suiteRow = await prisma.analysisSuite.create({
            data: { name: 'S', organizationId: acme.id, projectId: shared.project.id, createdById: leaver.id }
        });
        const artifact = await prisma.analysisSourceArtifact.create({
            data: { userId: leaver.id, analysisId: shared.analysis.id, filename: 'f', mimeType: 'text/plain', sha256: 'x', byteSize: 1 }
        });

        await hardDeleteUser(leaver.id);

        const kept = await survivor(shared.analysis.id);
        expect(kept.analysis.userId).toBe(owner.id);
        expect(kept.analysis.project.userId).toBe(owner.id);
        expect(kept.chunks.map((c) => c.userId)).toEqual([owner.id]);
        expect((await prisma.analysisSuite.findUnique({ where: { id: suiteRow.id } })).createdById).toBe(owner.id);
        expect((await prisma.analysisSourceArtifact.findUnique({ where: { id: artifact.id } })).userId).toBe(owner.id);
        // Personal work is still erased.
        expect((await survivor(mine.analysis.id)).analysis).toBeNull();
        expect(await prisma.project.findUnique({ where: { id: mine.project.id } })).toBeNull();
    });

    it('keeps work in an organization team whose only member is leaving', async () => {
        const owner = await user('owner');
        const leaver = await user('leaver');
        const acme = await org(owner, [[leaver, 'MEMBER']]);
        const team = await prisma.team.create({
            data: { name: 'T', slug: crypto.randomUUID(), ownerId: leaver.id, organizationId: acme.id, members: { create: { userId: leaver.id, role: 'OWNER' } } }
        });
        const shared = await document(leaver, { teamId: team.id });

        await hardDeleteUser(leaver.id);

        expect((await prisma.team.findUnique({ where: { id: team.id } })).ownerId).toBe(owner.id);
        const kept = await survivor(shared.analysis.id);
        expect(kept.analysis.userId).toBe(owner.id);
        expect(kept.analysis.project.userId).toBe(owner.id);
        expect(kept.chunks).toHaveLength(1);
    });

    it('transfers an organization with members instead of deleting it', async () => {
        const owner = await user('owner');
        const admin = await user('admin');
        const acme = await org(owner, [[admin, 'ADMIN']]);
        const shared = await document(owner, { organizationId: acme.id });

        await expect(requestAccountDeletion(owner.id)).rejects.toMatchObject({ statusCode: 409 });
        await hardDeleteUser(owner.id);

        const after = await prisma.organization.findUnique({ where: { id: acme.id }, include: { members: true } });
        expect(after.ownerId).toBe(admin.id);
        expect(after.members.map((m) => [m.userId, m.role])).toEqual([[admin.id, 'OWNER']]);
        expect((await survivor(shared.analysis.id)).analysis.userId).toBe(admin.id);
    });

    it('marks the successor of a purged organization as having had its trial', async () => {
        const owner = await user('owner');
        const admin = await user('admin');
        await org(owner, [[admin, 'ADMIN']]);
        expect((await prisma.user.findUnique({ where: { id: admin.id } })).orgTrialUsedAt).toBeNull();

        await hardDeleteUser(owner.id);

        expect((await prisma.user.findUnique({ where: { id: admin.id } })).orgTrialUsedAt).toBeInstanceOf(Date);
        // The new owner deleting that organization cannot start another trial.
        await prisma.organization.deleteMany({});
        await expect(prisma.$transaction((tx) => assertNoOpenTrial(tx, admin.id))).rejects.toMatchObject({ code: 'ORG_TRIAL_USED' });
    });

    it('gives an organization in trial to a member who holds no other trial, not to the first admin', async () => {
        const owner = await user('owner');
        const busy = await user('busy');
        const free = await user('free');
        // busy already owns an organization still in its trial; free owns nothing.
        await org(busy);
        const acme = await org(owner, [[busy, 'ADMIN'], [free, 'MEMBER']]);

        await hardDeleteUser(owner.id);

        expect((await prisma.organization.findUnique({ where: { id: acme.id } })).ownerId).toBe(free.id);
    });

    it('still hands over an organization in trial when every member already holds one', async () => {
        const owner = await user('owner');
        const busy = await user('busy');
        await org(busy);
        const acme = await org(owner, [[busy, 'ADMIN']]);

        await hardDeleteUser(owner.id);

        expect((await prisma.organization.findUnique({ where: { id: acme.id } })).ownerId).toBe(busy.id);
    });

    it('erases a sole-member organization together with its owner', async () => {
        const owner = await user('owner');
        const acme = await org(owner);
        const own = await document(owner, { organizationId: acme.id });
        await prisma.analysisSuite.create({
            data: { name: 'S', organizationId: acme.id, projectId: own.project.id, createdById: owner.id }
        });

        await hardDeleteUser(owner.id);

        expect(await prisma.organization.count()).toBe(0);
        expect(await prisma.analysisSuite.count()).toBe(0);
        expect(await prisma.analysis.count()).toBe(0);
        expect(await prisma.user.count()).toBe(0);
    });

    it('refuses, at the database, a bare user delete that would take shared data with it', async () => {
        const owner = await user('owner');
        const member = await user('member');
        const acme = await org(owner, [[member, 'MEMBER']]);
        await prisma.project.create({ data: { name: 'P', userId: member.id, organizationId: acme.id } });

        await expect(prisma.user.delete({ where: { id: owner.id } })).rejects.toThrow();
        await expect(prisma.user.delete({ where: { id: member.id } })).rejects.toThrow();
        expect(await prisma.organization.count()).toBe(1);
        expect(await prisma.project.count()).toBe(1);
    });

    it('leaves a suite standing when its creator row goes away', async () => {
        const owner = await user('owner');
        const other = await user('other');
        const acme = await org(owner);
        const suiteRow = await prisma.analysisSuite.create({ data: { name: 'S', organizationId: acme.id, createdById: other.id } });

        await prisma.user.delete({ where: { id: other.id } });

        expect((await prisma.analysisSuite.findUnique({ where: { id: suiteRow.id } })).createdById).toBeNull();
    });

    describe('organization trial rules against Postgres', () => {
        const mk = async (name = 'o') => user(name);

        it('lets a first organization through and stamps the owner', async () => {
            const owner = await mk();
            const created = await createOrganization(owner.id, { name: 'First Org' });
            expect(created.ownerId ?? owner.id).toBe(owner.id);
            expect((await prisma.user.findUnique({ where: { id: owner.id } })).orgTrialUsedAt).toBeInstanceOf(Date);
        });

        it('refuses a second organization while the first is in trial', async () => {
            const owner = await mk();
            await createOrganization(owner.id, { name: 'First Org' });
            await expect(createOrganization(owner.id, { name: 'Second Org' })).rejects.toMatchObject({ code: 'ORG_TRIAL_IN_USE' });
        });

        it('refuses delete-and-recreate: the mark survives the delete', async () => {
            const owner = await mk();
            const first = await createOrganization(owner.id, { name: 'First Org' });
            await prisma.organization.delete({ where: { id: first.id } });
            await expect(createOrganization(owner.id, { name: 'Again Org' })).rejects.toMatchObject({ code: 'ORG_TRIAL_USED' });
            expect(await prisma.organization.count({ where: { ownerId: owner.id } })).toBe(0);
        });

        it('allows another organization while the owner holds a paid one', async () => {
            const owner = await mk();
            const first = await createOrganization(owner.id, { name: 'First Org' });
            await prisma.organizationBilling.upsert({
                where: { organizationId: first.id },
                create: { organizationId: first.id, status: 'ACTIVE', onboardingStatus: 'ACTIVE' },
                update: { status: 'ACTIVE', onboardingStatus: 'ACTIVE' }
            });
            const second = await createOrganization(owner.id, { name: 'Second Org' });
            expect(second.id).not.toBe(first.id);
        });

        it('lets two concurrent creates through only once', async () => {
            const owner = await mk();
            const results = await Promise.allSettled([
                createOrganization(owner.id, { name: 'Race A' }),
                createOrganization(owner.id, { name: 'Race B' })
            ]);
            expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
            expect(await prisma.organization.count({ where: { ownerId: owner.id } })).toBe(1);
        });

        it('stamps the new owner on a transfer, so deleting the organization does not reset it', async () => {
            const owner = await mk('giver');
            const taker = await mk('taker');
            const first = await createOrganization(owner.id, { name: 'Handover Org' });
            await prisma.organizationMember.create({ data: { organizationId: first.id, userId: taker.id, role: 'ADMIN' } });
            await transferOrgOwnership(owner.id, first.id, { userId: taker.id });
            expect((await prisma.user.findUnique({ where: { id: taker.id } })).orgTrialUsedAt).toBeInstanceOf(Date);
            await prisma.organization.delete({ where: { id: first.id } });
            await expect(createOrganization(taker.id, { name: 'Fresh Org' })).rejects.toMatchObject({ code: 'ORG_TRIAL_USED' });
        });

        it('refuses a transfer that would give the new owner a second open trial', async () => {
            const giver = await mk('giver');
            const taker = await mk('taker');
            const given = await createOrganization(giver.id, { name: 'Given Org' });
            await createOrganization(taker.id, { name: 'Takers Org' });
            await prisma.organizationMember.create({ data: { organizationId: given.id, userId: taker.id, role: 'ADMIN' } });
            await expect(transferOrgOwnership(giver.id, given.id, { userId: taker.id })).rejects.toMatchObject({ code: 'ORG_TRIAL_IN_USE' });
        });
    });
});
