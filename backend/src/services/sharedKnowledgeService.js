import { Prisma } from '../generated/prisma/index.js';
import prisma from '../config/prisma.js';
import { auditAccountAction } from '../middleware/auditLogger.js';

/**
 * The shared knowledge pool.
 *
 * What it is: when a Personal or Pro author finalizes a document outside any team or organization,
 * its chunks join a pool that other people's drafts can draw on as context. The pool is read only
 * by the drafting model. It is never listed, searched, shown or named to another person, and a
 * pooled chunk never carries the author's document title or id.
 *
 * What it is not: Team and Organization work is never pooled. Those chunks stay inside the team or
 * organization, exactly as before. They may READ the pool (a higher plan includes everything a
 * lower plan has), but nothing they write ever enters it.
 *
 * Two gates, both fail closed:
 *   write  decideContribution()  once, when the document is finalized
 *   read   sharedPoolSql()       every time a draft retrieves context, so an opt-out, a plan
 *                                change, a move into a team, or an account deletion withdraws the
 *                                chunks immediately instead of at the next backfill
 */

/** Plans whose finalized work may enter the pool. TEAM never does. */
export const POOL_PLANS = Object.freeze(['PERSONAL', 'PRO']);

/**
 * Personal always shares: that is what the free plan trades for. Pro can switch it off, so the
 * stored switch only matters from Pro up. Pure; the read-side SQL below says the same thing.
 */
export const contributesToPool = ({ plan, contributeToPool }) =>
    plan === 'PERSONAL' || contributeToPool === true;

const err = (message, statusCode, code) => {
    const e = new Error(message);
    e.statusCode = statusCode;
    if (code) e.code = code;
    return e;
};

/** Why a person's finalized work cannot enter the pool, or null when it can. Pure. */
export function contributionBlocker({ plan, indexingProvider, inWorkspace }) {
    if (!POOL_PLANS.includes(plan)) return 'plan';
    if (inWorkspace) return 'workspace';
    if (indexingProvider) return 'own_key_indexing';
    return null;
}

/** Does the person own or belong to any team or organization? Those are private by definition. */
async function belongsToWorkspace(userId, db) {
    const [org, ownedOrg, team, ownedTeam] = await Promise.all([
        db.organizationMember.findFirst({ where: { userId }, select: { id: true } }),
        db.organization.findFirst({ where: { ownerId: userId }, select: { id: true } }),
        db.teamMember.findFirst({ where: { userId }, select: { id: true } }),
        db.team.findFirst({ where: { ownerId: userId }, select: { id: true } })
    ]);
    return Boolean(org || ownedOrg || team || ownedTeam);
}

/**
 * Should the chunks of this finalize join the pool? Decided once, at write time.
 *
 * @returns {Promise<{ shared: boolean, reason: string | null }>} reason is why not, for logs.
 */
export async function decideContribution({ authorId, actorId, projectId = null }, { db = prisma } = {}) {
    try {
        // Only the original author decides. A collaborator finalizing someone else's document must
        // not publish the author's text, whatever the collaborator's own settings say.
        if (!authorId || authorId !== actorId) return { shared: false, reason: 'not_author' };

        if (projectId) {
            const project = await db.project.findUnique({
                where: { id: projectId },
                select: { teamId: true, organizationId: true }
            });
            if (!project) return { shared: false, reason: 'project_missing' };
            if (project.teamId || project.organizationId) return { shared: false, reason: 'workspace_project' };
        }

        const user = await db.user.findUnique({
            where: { id: authorId },
            select: { plan: true, indexingProvider: true, contributeToPool: true, deletedAt: true }
        });
        if (!user || user.deletedAt) return { shared: false, reason: 'no_account' };
        if (!contributesToPool(user)) return { shared: false, reason: 'opted_out' };

        const blocker = contributionBlocker({
            plan: user.plan,
            indexingProvider: user.indexingProvider,
            inWorkspace: await belongsToWorkspace(authorId, db)
        });
        return blocker ? { shared: false, reason: blocker } : { shared: true, reason: null };
    } catch {
        return { shared: false, reason: 'lookup_failed' };
    }
}

/**
 * May this person's drafts draw on the pool? Their own switch, and, when they are working inside
 * an organization, that organization's policy (`allowSharedKnowledge: false` turns it off for
 * everyone in it). Fail closed on any lookup error.
 */
export async function canReadSharedPool(userId, organizationId = null, { db = prisma } = {}) {
    return (await getPoolReadAccess(userId, organizationId, { db })).allowed;
}

/**
 * Same decision as canReadSharedPool, plus whether the reader indexes with their own key. Pool
 * chunks are embedded by the platform, so for those readers the search also needs a platform
 * embedding of the query. Fails closed: any lookup error is "not allowed".
 */
export async function getPoolReadAccess(userId, organizationId = null, { db = prisma } = {}) {
    const denied = { allowed: false, ownKey: false };
    try {
        if (!userId || typeof db.user?.findUnique !== 'function') return denied;
        const user = await db.user.findUnique({ where: { id: userId }, select: { usePool: true, indexingProvider: true } });
        if (!user || user.usePool === false) return denied;
        if (organizationId) {
            const org = await db.organization.findUnique({ where: { id: organizationId }, select: { policies: true } });
            if (!org || org.policies?.allowSharedKnowledge === false) return denied;
        }
        // Inside an organization its own embeddings policy decides; the personal choice never applies there.
        return { allowed: true, ownKey: !organizationId && Boolean(user.indexingProvider) };
    } catch {
        return denied;
    }
}

/**
 * SQL predicate for rows of `KnowledgeChunk kc` joined to `Analysis a`: the chunks that are in the
 * pool right now, other than the reader's own (those already come through normal visibility).
 *
 * Re-checks the author at read time, not just the flag set at finalize: still contributing, still
 * Personal or Pro, not deleted, not using their own indexing key, not in any team or organization,
 * and the document still sits outside any team or organization project.
 */
export const sharedPoolSql = (readerId) => Prisma.sql`
    (
        kc."sharedPool" = true
        AND kc."userId" IS DISTINCT FROM ${readerId}
        AND EXISTS (
            SELECT 1 FROM "User" pu
            WHERE pu.id = kc."userId"
                AND pu."deletedAt" IS NULL
                AND (pu.plan::text = 'PERSONAL' OR pu."contributeToPool" = true)
                AND pu."indexingProvider" IS NULL
                AND pu.plan::text IN (${Prisma.join([...POOL_PLANS])})
                AND NOT EXISTS (SELECT 1 FROM "organization_members" pom WHERE pom."userId" = pu.id)
                AND NOT EXISTS (SELECT 1 FROM "organizations" po WHERE po."ownerId" = pu.id)
                AND NOT EXISTS (SELECT 1 FROM "team_members" ptm WHERE ptm."userId" = pu.id)
                AND NOT EXISTS (SELECT 1 FROM "teams" pt WHERE pt."ownerId" = pu.id)
        )
        AND (
            a."projectId" IS NULL
            OR EXISTS (
                SELECT 1 FROM "Project" sp
                WHERE sp.id = a."projectId" AND sp."teamId" IS NULL AND sp."organizationId" IS NULL
            )
        )
    )
`;

/**
 * Of these pooled chunk ids, how many are still in the pool for this reader right now. A draft that
 * resumes after an opt-out, a plan change or a move into a team must not reuse text that has since
 * been withdrawn, so the checkpoint keeps the ids and asks again.
 */
export async function countStillPooled(chunkIds, readerId, { db = prisma } = {}) {
    if (!Array.isArray(chunkIds) || chunkIds.length === 0) return 0;
    try {
        const rows = await db.$queryRaw`
            SELECT kc.id
            FROM "KnowledgeChunk" kc
            JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
            WHERE kc.id IN (${Prisma.join(chunkIds)})
                AND kc."isActive" = true
                AND ${sharedPoolSql(readerId)}
        `;
        return rows.length;
    } catch {
        return 0;
    }
}

/** What the settings card shows. */
export async function getSharedKnowledge(userId, { db = prisma } = {}) {
    const user = await db.user.findUnique({
        where: { id: userId },
        select: { plan: true, indexingProvider: true, contributeToPool: true, usePool: true }
    });
    if (!user) throw err('Account not found', 404, 'NOT_FOUND');
    const blocker = contributionBlocker({
        plan: user.plan,
        indexingProvider: user.indexingProvider,
        inWorkspace: await belongsToWorkspace(userId, db)
    });
    return {
        contribute: contributesToPool(user),
        // Personal cannot turn sharing off; Pro and above can.
        contributeLocked: user.plan === 'PERSONAL',
        use: user.usePool,
        // Why contributing has no effect for this person right now, or null when it does.
        contributeBlockedBy: blocker
    };
}

export async function setSharedKnowledge(userId, { contribute, use }, { db = prisma } = {}) {
    const current = await db.user.findUnique({
        where: { id: userId },
        select: { plan: true, contributeToPool: true, usePool: true }
    });
    if (!current) throw err('Account not found', 404, 'NOT_FOUND');
    if (contribute === false && current.plan === 'PERSONAL') {
        throw err('Sharing is on for the free plan. Pro can turn it off.', 403, 'PLAN_REQUIRED');
    }

    const data = {};
    if (typeof contribute === 'boolean' && contribute !== current.contributeToPool) data.contributeToPool = contribute;
    if (typeof use === 'boolean' && use !== current.usePool) data.usePool = use;

    if (Object.keys(data).length > 0) {
        await db.user.update({ where: { id: userId }, data });
        await auditAccountAction(userId, 'SHARED_KNOWLEDGE_CHANGED', {
            contribute: { from: current.contributeToPool, to: data.contributeToPool ?? current.contributeToPool },
            use: { from: current.usePool, to: data.usePool ?? current.usePool }
        });
    }
    return getSharedKnowledge(userId, { db });
}
