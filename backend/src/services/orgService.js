import { SUPPORT_EMAIL } from '../utils/contact.js';
import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import { auditOrgAction } from '../middleware/auditLogger.js';
import { publishProjectRoomSignal } from './projectMemberService.js';
import { encryptData, maskSensitiveData } from '../utils/dataEncryption.js';
import { validateTeiUrl } from './knowledge/embeddings/drivers.js';
import { notifyPlatformOps } from './superAdmin/opsNotifier.js';
import { orderLimitCents } from './billing/orderLimit.js';
import { evaluateOrgAccess, ORG_VIEWER_CAP, ORG_VIEWER_ROLE } from './planService.js';
import {
    assertOrgAccess,
    assertOrgCapability,
    assertTeamAccess,
    computeOrgCapabilities,
    invalidateProjectMembersCaches,
    invalidateTeamMembersCaches,
    ORG_ROLE_RANK,
    organizationAccessWhere,
    projectAccessWhere,
    resolveOrgAccess
} from '../utils/ownership.js';
import { ORG_INCLUDED_PEOPLE } from '../config/orgPlan.js';

const FRONTEND_URL = () => (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const httpError = (statusCode, message, code = null) =>
    Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });

const DEFAULT_ORG_EMBEDDINGS_POLICY = {
    mode: 'lexical_only',
    provisioningStatus: 'PENDING_DEDICATED_TEI',
    privateTeiUrl: null,
    opsManagedTeiUrl: null,
    hasPrivateTeiToken: false,
    maskedTeiToken: null
};

/**
 * Strip encrypted secrets (`encryptedTeiToken`) and raw token fields from organization policies
 * before sending any Organization payload to API clients or UI components.
 */
export function sanitizeOrgPolicies(policies) {
    if (!policies || typeof policies !== 'object') return policies ?? null;
    const { embeddings, ...rest } = policies;
    if (!embeddings || typeof embeddings !== 'object') {
        return {
            ...rest,
            embeddings: { ...DEFAULT_ORG_EMBEDDINGS_POLICY }
        };
    }
    const {
        encryptedTeiToken,
        privateTeiToken: _rawToken,
        ...safeEmbeddings
    } = embeddings;
    return {
        ...rest,
        embeddings: {
            mode: safeEmbeddings.mode || 'lexical_only',
            provisioningStatus: safeEmbeddings.provisioningStatus || 'PENDING_DEDICATED_TEI',
            privateTeiUrl: safeEmbeddings.privateTeiUrl || null,
            opsManagedTeiUrl: safeEmbeddings.opsManagedTeiUrl || null,
            allowThirdPartyEmbeddings: Boolean(safeEmbeddings.allowThirdPartyEmbeddings),
            openaiModel: safeEmbeddings.openaiModel || null,
            geminiModel: safeEmbeddings.geminiModel || null,
            hasPrivateTeiToken: Boolean(encryptedTeiToken || safeEmbeddings.hasPrivateTeiToken),
            maskedTeiToken: safeEmbeddings.maskedTeiToken || null,
            ...(safeEmbeddings.provisionedAt ? { provisionedAt: safeEmbeddings.provisionedAt } : {}),
            ...(safeEmbeddings.serverReadyAt ? { serverReadyAt: safeEmbeddings.serverReadyAt } : {}),
            ...(safeEmbeddings.serverWorkStartedAt ? { serverWorkStartedAt: safeEmbeddings.serverWorkStartedAt } : {})
        }
    };
}

/**
 * Validate, SSRF-guard, and encrypt incoming `policies.embeddings` updates while preserving
 * existing encrypted TEI credentials and platform-managed TEI URLs unless explicitly cleared.
 */
export async function resolveUpdatedOrgPolicies(existingPolicies = {}, incomingPolicies = {}) {
    const base = (existingPolicies && typeof existingPolicies === 'object') ? existingPolicies : {};
    const prevEmb = (base.embeddings && typeof base.embeddings === 'object') ? base.embeddings : {};
    const nextRaw = (incomingPolicies && typeof incomingPolicies === 'object') ? incomingPolicies : {};

    if (!nextRaw.embeddings) {
        return {
            mergedPolicies: {
                ...base,
                ...nextRaw,
                embeddings: {
                    ...DEFAULT_ORG_EMBEDDINGS_POLICY,
                    ...prevEmb
                }
            },
            embeddingPolicyChanged: false
        };
    }

    const incEmb = nextRaw.embeddings;
    // Customer-entered URLs are governed solely by ALLOW_PRIVATE_NETWORK_TEI_URLS so enabling
    // ALLOW_INTERNAL_EMBEDDING_URLS for local Docker TEI never opens SSRF in org settings.
    const allowPrivateNetworkTei = process.env.ALLOW_PRIVATE_NETWORK_TEI_URLS === 'true';

    let nextPrivateTeiUrl = prevEmb.privateTeiUrl || null;
    if (incEmb.privateTeiUrl !== undefined) {
        const trimmedUrl = incEmb.privateTeiUrl ? String(incEmb.privateTeiUrl).trim() : '';
        if (!trimmedUrl) {
            nextPrivateTeiUrl = null;
        } else if (trimmedUrl !== prevEmb.privateTeiUrl) {
            try {
                nextPrivateTeiUrl = await validateTeiUrl(trimmedUrl, { allowInternal: allowPrivateNetworkTei });
            } catch (err) {
                throw httpError(400, err.message, 'INVALID_TEI_URL');
            }
        }
    }

    let encryptedTeiToken = prevEmb.encryptedTeiToken || null;
    let maskedTeiToken = prevEmb.maskedTeiToken || null;
    let hasPrivateTeiToken = Boolean(prevEmb.encryptedTeiToken || prevEmb.hasPrivateTeiToken);

    if (incEmb.clearPrivateTeiToken === true) {
        encryptedTeiToken = null;
        maskedTeiToken = null;
        hasPrivateTeiToken = false;
    } else if (typeof incEmb.privateTeiToken === 'string' && incEmb.privateTeiToken.trim().length > 0) {
        const rawSecret = incEmb.privateTeiToken.trim();
        encryptedTeiToken = encryptData(rawSecret);
        maskedTeiToken = maskSensitiveData(rawSecret);
        hasPrivateTeiToken = true;
    }

    const nextMode = incEmb.mode || prevEmb.mode || 'lexical_only';
    const opsManagedTeiUrl = prevEmb.opsManagedTeiUrl || null;
    const nextProvisioningStatus = prevEmb.provisioningStatus === 'SUSPENDED' && !nextPrivateTeiUrl
        ? 'SUSPENDED'
        : (nextPrivateTeiUrl || opsManagedTeiUrl || nextMode === 'org_byok_openai' || nextMode === 'org_byok_gemini' || nextMode === 'platform_hybrid')
            ? 'ACTIVE'
            : 'PENDING_DEDICATED_TEI';

    const mergedEmb = {
        mode: nextMode,
        provisioningStatus: nextProvisioningStatus,
        privateTeiUrl: nextPrivateTeiUrl,
        opsManagedTeiUrl,
        allowThirdPartyEmbeddings: incEmb.allowThirdPartyEmbeddings !== undefined
            ? Boolean(incEmb.allowThirdPartyEmbeddings)
            : Boolean(prevEmb.allowThirdPartyEmbeddings),
        openaiModel: incEmb.openaiModel !== undefined
            ? (incEmb.openaiModel ? String(incEmb.openaiModel).trim() : null)
            : (prevEmb.openaiModel || null),
        geminiModel: incEmb.geminiModel !== undefined
            ? (incEmb.geminiModel ? String(incEmb.geminiModel).trim() : null)
            : (prevEmb.geminiModel || null),
        hasPrivateTeiToken,
        maskedTeiToken,
        ...(prevEmb.embeddingModel ? { embeddingModel: prevEmb.embeddingModel } : {}),
        ...(prevEmb.teiModelName ? { teiModelName: prevEmb.teiModelName } : {}),
        ...(encryptedTeiToken ? { encryptedTeiToken } : {}),
        ...(prevEmb.provisionedAt ? { provisionedAt: prevEmb.provisionedAt } : {}),
        // Set by ops, never by the owner: an incoming policy cannot add or remove it.
        ...(prevEmb.serverReadyAt ? { serverReadyAt: prevEmb.serverReadyAt } : {}),
        ...(prevEmb.serverWorkStartedAt ? { serverWorkStartedAt: prevEmb.serverWorkStartedAt } : {})
    };

    const { embeddings: _discarded, ...restIncoming } = nextRaw;
    return {
        mergedPolicies: {
            ...base,
            ...restIncoming,
            embeddings: mergedEmb
        },
        embeddingPolicyChanged: true
    };
}

/** Every project the organization governs, whether linked directly or through its team. */
const orgProjectsWhere = (organizationId) => ({
    OR: [{ organizationId }, { team: { organizationId } }]
});

/** The subset of those projects the caller may open. Every org list and count goes through this. */
const visibleOrgProjectsWhere = (organizationId, userId) => ({
    AND: [orgProjectsWhere(organizationId), projectAccessWhere(userId)]
});

async function countOrgDocuments(organizationId, userId) {
    if (typeof prisma.analysis?.count !== 'function') return 0;
    return prisma.analysis.count({
        where: { status: { not: 'DRAFT' }, project: visibleOrgProjectsWhere(organizationId, userId) }
    });
}

async function listOrgUserIds(organizationId) {
    if (typeof prisma.organizationMember?.findMany !== 'function') return [];
    const members = await prisma.organizationMember.findMany({ where: { organizationId }, select: { userId: true } });
    return (members || []).map((m) => m.userId);
}

/** Row lock serializing ownership changes against removals and deletion; returns the live owner. */
async function lockOrganizationOwner(tx, organization) {
    if (typeof tx.$queryRaw !== 'function') return organization.ownerId;
    const rows = await tx.$queryRaw`SELECT "ownerId" FROM "organizations" WHERE id = ${organization.id} FOR UPDATE`;
    return rows?.[0]?.ownerId || organization.ownerId;
}

/** Revoke every unused org, team and project invite a user issued inside this organization. */
async function revokePendingInvitesBy(tx, organizationId, inviterId) {
    const where = { invitedById: inviterId, acceptedAt: null, revokedAt: null };
    const data = { revokedAt: new Date() };
    await tx.organizationInvite.updateMany({ where: { ...where, organizationId }, data });
    await tx.teamInvite.updateMany({ where: { ...where, team: { organizationId } }, data });
    await tx.projectInvite.updateMany({ where: { ...where, project: orgProjectsWhere(organizationId) }, data });
}

export function baseSlugFromName(name) {
    const cleaned = String(name || '')
        .slice(0, 120)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
    let start = 0;
    let end = cleaned.length;
    while (start < end && cleaned[start] === '-') start++;
    while (end > start && cleaned[end - 1] === '-') end--;
    return cleaned.slice(start, end).slice(0, 48) || 'org';
}

export async function buildDefaultOrgPolicies(policies = null) {
    const defaults = {
        defaultFormatId: 'ieee830',
        requireOrgProviderKeys: false,
        baselineRulesByCategory: {},
        embeddings: { ...DEFAULT_ORG_EMBEDDINGS_POLICY }
    };
    const { mergedPolicies } = await resolveUpdatedOrgPolicies(defaults, policies || defaults);
    return mergedPolicies;
}

export function formatOrganizationSummary(org, myRole = 'OWNER') {
    const { brandingJson, policies, ...rest } = org;
    return {
        ...rest,
        policies: sanitizeOrgPolicies(policies),
        branding: brandingJson ?? null,
        myRole,
        capabilities: computeOrgCapabilities(myRole)
    };
}

export async function createOrganizationInTx(tx, userId, { name, slug, domain = null, branding = null, initialPolicies }) {
    // The free trial is used from the first organization on, and the mark outlives it.
    if (typeof tx.$executeRaw === 'function') {
        await tx.$executeRaw`UPDATE "User" SET "orgTrialUsedAt" = NOW() WHERE id = ${userId} AND "orgTrialUsedAt" IS NULL`;
    }
    return tx.organization.create({
        data: {
            name: String(name || '').trim(),
            slug,
            domain: domain ? String(domain).trim().toLowerCase() : null,
            brandingJson: branding || null,
            policies: initialPolicies,
            ownerId: userId,
            members: {
                create: {
                    userId,
                    role: 'OWNER'
                }
            },
            ...(typeof tx.organizationBilling !== 'undefined'
                ? {
                    billing: {
                        create: {
                            planTier: 'TRIAL',
                            status: 'TRIALING',
                            seatLimit: ORG_INCLUDED_PEOPLE,
                            onboardingStatus: 'NEEDS_SETUP'
                        }
                    }
                }
                : {})
        },
        include: {
            owner: { select: { id: true, name: true, email: true, image: true } },
            _count: {
                select: {
                    members: true,
                    teams: true,
                    projects: true,
                    templates: true,
                    suites: true
                }
            }
        }
    });
}

export async function listOrganizations(userId) {
    const orgs = await prisma.organization.findMany({
        where: organizationAccessWhere(userId),
        orderBy: { updatedAt: 'desc' },
        include: {
            owner: { select: { id: true, name: true, email: true, image: true } },
            members: {
                where: { userId },
                select: { role: true }
            },
            _count: {
                select: {
                    members: true,
                    teams: true,
                    projects: true,
                    templates: true,
                    suites: true
                }
            }
        }
    });

    return Promise.all(orgs.map(async ({ members, brandingJson, policies, ...org }) => {
        const myRole = org.ownerId === userId ? 'OWNER' : (members?.[0]?.role || 'AUDITOR');
        return {
            ...org,
            policies: sanitizeOrgPolicies(policies),
            _count: { ...(org._count || {}), analyses: await countOrgDocuments(org.id, userId) },
            branding: brandingJson ?? null,
            myRole,
            capabilities: computeOrgCapabilities(myRole)
        };
    }));
}

/** Owned organizations that are in their trial, or whose trial ended without a plan. */
async function findOpenTrialOrgs(tx, userId, now) {
    const owned = await tx.organization.findMany({
        where: { ownerId: userId },
        select: { id: true, name: true, createdAt: true, billing: { select: { status: true, onboardingStatus: true, trialEndsAt: true } } }
    });
    return {
        owned: owned || [],
        open: (owned || []).filter((org) => {
            const { reason } = evaluateOrgAccess(org, now);
            return reason === 'trial' || reason === 'trial_ended';
        })
    };
}

/**
 * Which of these users already hold an organization that is still in its trial (or whose trial
 * ended without a plan). Used to hand an organization in trial to someone who does not.
 */
export async function usersWithOpenTrial(tx, userIds, now = new Date()) {
    if (!userIds.length) return new Set();
    const owned = await tx.organization.findMany({
        where: { ownerId: { in: userIds } },
        select: { ownerId: true, createdAt: true, billing: { select: { status: true, onboardingStatus: true, trialEndsAt: true } } }
    });
    return new Set((owned || [])
        .filter((org) => ['trial', 'trial_ended'].includes(evaluateOrgAccess(org, now).reason))
        .map((org) => org.ownerId));
}

/**
 * One free organization trial per owner. Every organization starts with a 7 day trial that also
 * lifts the owner's personal limits, so without limits a person could open a new organization
 * each week and never pay. Two rules, checked together:
 *  1. Never two open trials: an organization still in its trial, or whose trial ended without a
 *     plan, blocks creating another (ORG_TRIAL_IN_USE).
 *  2. The trial comes with the first organization: User.orgTrialUsedAt is stamped when it is
 *     created and survives deleting it. After that, a new organization is allowed only while the
 *     owner holds a paid one (ORG_TRIAL_USED), so delete-and-recreate no longer buys a new trial.
 *     A paying owner's later organizations do get their own trial: they are customers adding a workspace.
 * Runs inside the creating transaction under a lock on the owner's row, so two requests cannot
 * both pass. The stamp itself is written by createOrganizationInTx.
 */
export async function assertNoOpenTrial(tx, userId, now = new Date()) {
    let trialUsedAt = null;
    if (typeof tx.$queryRaw === 'function') {
        const rows = await tx.$queryRaw`SELECT id, "orgTrialUsedAt" FROM "User" WHERE id = ${userId} FOR UPDATE`;
        trialUsedAt = rows?.[0]?.orgTrialUsedAt || null;
    }
    const { owned, open } = await findOpenTrialOrgs(tx, userId, now);
    if (open.length > 0) {
        throw httpError(
            409,
            `You already have an organization on a free trial (${open[0].name}). Activate a plan for it before you create another.`,
            'ORG_TRIAL_IN_USE'
        );
    }
    const holdsPaidOrg = owned.some((org) => evaluateOrgAccess(org, now).reason === 'paid');
    if (trialUsedAt && !holdsPaidOrg) {
        throw httpError(
            409,
            `You have already used your free organization trial. Write to ${SUPPORT_EMAIL} and we will help you set up another.`,
            'ORG_TRIAL_USED'
        );
    }
}

/**
 * An organization handed to a new owner must not give them a second open trial. Only applies
 * while the transferred organization is itself in its trial; a paid one carries no trial.
 */
export async function assertTransferKeepsOneTrial(tx, targetUserId, organization, now = new Date()) {
    const { reason } = evaluateOrgAccess(organization, now);
    if (reason !== 'trial' && reason !== 'trial_ended') return;
    // Same lock the creating path takes, so a transfer and a create cannot both pass.
    if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${targetUserId} FOR UPDATE`;
    }
    const { open } = await findOpenTrialOrgs(tx, targetUserId, now);
    if (open.length > 0) {
        throw httpError(
            409,
            'The new owner already has an organization on a free trial. They need to activate a plan for it before they can take over this one.',
            'ORG_TRIAL_IN_USE'
        );
    }
}

export async function createOrganization(userId, { name, slug = null, domain = null, branding = null, policies = null }) {
    const trimmedName = String(name || '').trim();
    const candidateBase = slug ? baseSlugFromName(slug) : baseSlugFromName(trimmedName);
    const initialPolicies = await buildDefaultOrgPolicies(policies);

    let createdOrg = null;
    for (let attempt = 0; attempt < 5; attempt++) {
        const candidateSlug = attempt === 0 && slug
            ? candidateBase
            : `${candidateBase}-${crypto.randomBytes(attempt === 0 ? 2 : 3).toString('hex')}`;
        try {
            createdOrg = await prisma.$transaction(async (tx) => {
                await assertNoOpenTrial(tx, userId);
                return createOrganizationInTx(tx, userId, {
                    name: trimmedName,
                    slug: candidateSlug,
                    domain,
                    branding,
                    initialPolicies
                });
            });
            break;
        } catch (err) {
            if (err?.code === 'P2002' && (!slug || attempt === 0)) {
                if (slug) {
                    const conflict = new Error(`Organization slug "${candidateSlug}" is already taken`);
                    conflict.statusCode = 409;
                    throw conflict;
                }
                continue;
            }
            throw err;
        }
    }

    await auditOrgAction(userId, createdOrg.id, 'ORG_CREATED', { name: createdOrg.name, slug: createdOrg.slug });
    void notifyPlatformOps({
        eventType: 'ORG_CREATED',
        summary: `New Organization created: ${createdOrg.slug}`,
        fields: {
            orgSlug: createdOrg.slug,
            planTier: 'TRIAL',
            onboardingStatus: 'NEEDS_SETUP'
        }
    });

    return formatOrganizationSummary(createdOrg, 'OWNER');
}

export async function getOrganization(userId, orgIdOrSlug) {
    const { organization, role, capabilities } = await assertOrgAccess(orgIdOrSlug, userId, 'AUDITOR');

    const full = await prisma.organization.findUnique({
        where: { id: organization.id },
        include: {
            owner: { select: { id: true, name: true, email: true, image: true } },
            members: {
                include: {
                    user: { select: { id: true, name: true, email: true, image: true } }
                },
                orderBy: [{ role: 'desc' }, { createdAt: 'asc' }]
            },
            teams: {
                include: {
                    owner: { select: { id: true, name: true, email: true } },
                    _count: { select: { members: true, projects: true } }
                },
                orderBy: { name: 'asc' }
            },
            invites: capabilities.canManageMembers
                ? {
                    where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
                    orderBy: { createdAt: 'desc' },
                    select: {
                        id: true,
                        email: true,
                        role: true,
                        expiresAt: true,
                        createdAt: true,
                        invitedBy: { select: { id: true, name: true, email: true } }
                    }
                }
                : false,
            ...(typeof prisma.organizationBilling?.findUnique === 'function'
                ? {
                    billing: {
                        select: {
                            planTier: true,
                            status: true,
                            billingCycle: true,
                            seatLimit: true,
                            dedicatedServerRegion: true,
                            dodoSubscriptionId: true,
                            currentPeriodEnd: true,
                            trialEndsAt: true,
                            onboardingStatus: true,
                            opsContactEmail: capabilities.canManagePolicies,
                            intakeJson: capabilities.canManagePolicies,
                            intakeSubmittedAt: true,
                            estimatedReadyAt: true,
                            activatedAt: true
                        }
                    }
                }
                : {}),
            _count: {
                select: {
                    members: true,
                    teams: true,
                    projects: true,
                    templates: true,
                    suites: true
                }
            }
        }
    });

    const analysesCount = await countOrgDocuments(organization.id, userId);

    const { brandingJson, policies: fullPolicies, billing: rawBilling, ...fullRest } = full;
    let safeBilling = rawBilling;
    if (rawBilling && typeof rawBilling === 'object') {
        const { dodoSubscriptionId, ...billingRest } = rawBilling;
        safeBilling = {
            ...billingRest,
            // Whether this organization paid through checkout. The same for every role, so every page
            // can tell a paid organization from one still waiting on us.
            paidViaCheckout: Boolean(dodoSubscriptionId) && ['ACTIVE', 'PAST_DUE'].includes(billingRest.status),
            hasBillingPortal: role === 'OWNER' && Boolean(dodoSubscriptionId),
            // The most one online checkout may cost, in cents; null when there is no cap. Lets the
            // billing page offer "Request a quote" before someone builds an order we would refuse.
            orderLimitCents: orderLimitCents()
        };
    }
    return {
        ...fullRest,
        ...(rawBilling !== undefined ? { billing: safeBilling } : {}),
        policies: sanitizeOrgPolicies(fullPolicies),
        branding: brandingJson ?? null,
        _count: {
            ...(fullRest._count || {}),
            analyses: analysesCount
        },
        myRole: role,
        capabilities
    };
}

export async function updateOrganization(userId, orgIdOrSlug, patch = {}) {
    const { organization, role } = await assertOrgCapability(orgIdOrSlug, userId, 'canManagePolicies');

    let nextPolicies = patch.policies;
    let embeddingPolicyChanged = false;
    if (patch.policies !== undefined) {
        const resolved = await resolveUpdatedOrgPolicies(organization.policies || {}, patch.policies || {});
        nextPolicies = resolved.mergedPolicies;
        embeddingPolicyChanged = resolved.embeddingPolicyChanged;
    }

    const updated = await prisma.organization.update({
        where: { id: organization.id },
        data: {
            ...(patch.name !== undefined ? { name: String(patch.name).trim() } : {}),
            ...(patch.domain !== undefined ? { domain: patch.domain ? String(patch.domain).trim().toLowerCase() : null } : {}),
            ...(patch.branding !== undefined ? { brandingJson: patch.branding } : {}),
            ...(patch.policies !== undefined ? { policies: nextPolicies } : {})
        }
    });

    await auditOrgAction(userId, organization.id, 'ORG_UPDATED', { fields: Object.keys(patch) });
    if (embeddingPolicyChanged) {
        await auditOrgAction(userId, organization.id, 'ORG_EMBEDDING_POLICY_UPDATED', {
            mode: nextPolicies?.embeddings?.mode,
            provisioningStatus: nextPolicies?.embeddings?.provisioningStatus,
            hasPrivateTeiUrl: Boolean(nextPolicies?.embeddings?.privateTeiUrl),
            hasPrivateTeiToken: Boolean(nextPolicies?.embeddings?.hasPrivateTeiToken)
        });
    }
    const { brandingJson, policies: updatedPolicies, ...updatedRest } = updated;
    return {
        ...updatedRest,
        policies: sanitizeOrgPolicies(updatedPolicies),
        branding: brandingJson ?? null,
        myRole: role,
        capabilities: computeOrgCapabilities(role)
    };
}

export async function deleteOrganization(userId, orgIdOrSlug) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'OWNER');

    await auditOrgAction(userId, organization.id, 'ORG_DELETED', { name: organization.name });
    const memberIds = await listOrgUserIds(organization.id);

    await prisma.$transaction(async (tx) => {
        const ownerId = await lockOrganizationOwner(tx, organization);
        // The FK sets organizationId to NULL on delete, which would turn each non-team org project
        // into the personal project of whoever created it. Custody goes to the org owner first.
        const rootProjects = { organizationId: organization.id, teamId: null };
        await tx.knowledgeChunk?.updateMany({
            where: { userId: { not: null }, sourceAnalysis: { project: rootProjects } },
            data: { userId: ownerId }
        });
        await tx.analysis.updateMany({ where: { project: rootProjects }, data: { userId: ownerId } });
        await tx.project.updateMany({ where: rootProjects, data: { userId: ownerId } });
        // Detach teams cleanly instead of deleting them — standalone teams survive org deletion.
        await tx.team.updateMany({
            where: { organizationId: organization.id },
            data: { organizationId: null }
        });
        await tx.organization.delete({ where: { id: organization.id } });
    });

    await invalidateProjectMembersCaches(null, [userId, ...memberIds]);
    return { deleted: true, id: organization.id };
}

export async function transferOrgOwnership(userId, orgIdOrSlug, { userId: targetUserId }) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'OWNER');
    if (organization.ownerId !== userId) {
        throw httpError(403, 'Only the organization owner can transfer ownership', 'FORBIDDEN');
    }
    if (targetUserId === userId) {
        throw httpError(400, 'You already own this organization');
    }

    const target = await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: organization.id, userId: targetUserId } },
        include: { user: { select: { deletedAt: true } } }
    });
    if (!target) {
        throw httpError(404, 'The new owner must already be a member of this organization');
    }
    if (target.user?.deletedAt) {
        throw httpError(409, 'That account is scheduled for deletion and cannot own an organization');
    }

    await prisma.$transaction(async (tx) => {
        if (await lockOrganizationOwner(tx, organization) !== userId) {
            throw httpError(409, 'Organization ownership changed concurrently');
        }
        // The Dodo customer, its invoices and the billing portal belong to the owner who paid, and
        // only the owner may manage billing. Moving ownership under a live subscription would leave
        // the new owner unable to change or cancel it, and the old one unable to either.
        const billing = await tx.organizationBilling.findUnique({
            where: { organizationId: organization.id },
            select: { status: true, dodoSubscriptionId: true, seatLimit: true }
        });
        // An Auditor who becomes owner stops being a free viewer, and the previous owner stays on as
        // an administrator, so the move adds one person. It needs a free seat like any invite would.
        if (target.role === ORG_VIEWER_ROLE) {
            assertRoomFor('OWNER', await orgHeadcount(tx, organization.id), billing?.seatLimit ?? ORG_INCLUDED_PEOPLE);
        }
        if (billing?.dodoSubscriptionId && ['ACTIVE', 'PAST_DUE'].includes(billing.status)) {
            throw httpError(
                409,
                `This organization has an active paid plan, and its billing stays with the current owner. Write to ${SUPPORT_EMAIL} to move billing to the new owner first.`,
                'ORG_TRANSFER_BLOCKED_BY_BILLING'
            );
        }
        // Handing over an organization that is still in its trial must not leave the new owner with
        // two open trials.
        const transferred = await tx.organization.findUnique({
            where: { id: organization.id },
            select: { id: true, name: true, createdAt: true, billing: { select: { status: true, onboardingStatus: true, trialEndsAt: true } } }
        });
        if (transferred) await assertTransferKeepsOneTrial(tx, targetUserId, transferred);
        // Whoever holds an organization has had its trial; deleting it must not hand them a new one.
        if (typeof tx.$executeRaw === 'function') {
            await tx.$executeRaw`UPDATE "User" SET "orgTrialUsedAt" = NOW() WHERE id = ${targetUserId} AND "orgTrialUsedAt" IS NULL`;
        }
        await tx.organization.update({ where: { id: organization.id }, data: { ownerId: targetUserId } });
        const promoted = await tx.organizationMember.updateMany({ where: { id: target.id }, data: { role: 'OWNER' } });
        if (promoted.count === 0) {
            throw httpError(409, 'The new owner left the organization concurrently');
        }
        await tx.organizationMember.upsert({
            where: { organizationId_userId: { organizationId: organization.id, userId } },
            create: { organizationId: organization.id, userId, role: 'ADMIN' },
            update: { role: 'ADMIN' }
        });
        // Only an owner may invite ADMINs, so the ones issued by the previous owner lapse.
        await tx.organizationInvite.updateMany({
            where: { organizationId: organization.id, invitedById: userId, role: 'ADMIN', acceptedAt: null, revokedAt: null },
            data: { revokedAt: new Date() }
        });
    });

    await invalidateProjectMembersCaches(null, [userId, targetUserId]);
    await auditOrgAction(userId, organization.id, 'ORG_OWNERSHIP_TRANSFERRED', { previousOwnerId: userId, newOwnerId: targetUserId });
    return { transferred: true, organizationId: organization.id, ownerId: targetUserId };
}

export async function listAttachableTeams(userId, orgIdOrSlug) {
    await assertOrgCapability(orgIdOrSlug, userId, 'canManageTeams');
    return prisma.team.findMany({
        where: { organizationId: null, ownerId: userId },
        orderBy: { updatedAt: 'desc' },
        select: {
            id: true,
            name: true,
            slug: true,
            description: true,
            _count: { select: { members: true, projects: true } }
        }
    });
}

export async function createOrgTeam(userId, orgIdOrSlug, { name, description = null }) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageTeams');
    const trimmed = String(name || '').trim();
    const slug = `${baseSlugFromName(trimmed)}-${crypto.randomBytes(3).toString('hex')}`;

    const team = await prisma.$transaction(async (tx) => {
        const created = await tx.team.create({
            data: {
                name: trimmed,
                slug,
                description: description ? String(description).trim() : null,
                ownerId: userId,
                organizationId: organization.id,
                members: {
                    create: { userId, role: 'OWNER' }
                }
            },
            include: {
                owner: { select: { id: true, name: true, email: true } },
                _count: { select: { members: true, projects: true } }
            }
        });
        return created;
    });

    await invalidateTeamMembersCaches(team.id, [userId]);
    await auditOrgAction(userId, organization.id, 'ORG_TEAM_CREATED', { teamId: team.id, name: team.name }, 'team', team.id);
    return team;
}

export async function attachTeamToOrg(userId, orgIdOrSlug, { teamId }) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageTeams');
    const { team } = await assertTeamAccess(teamId, userId, 'ADMIN');
    // Attaching hands the organization OWNER-level authority over the team, so only its owner may consent.
    if (team.ownerId !== userId) {
        throw httpError(403, 'Only the team owner can attach a team to an organization', 'FORBIDDEN');
    }

    if (team.organizationId && team.organizationId !== organization.id) {
        const conflict = new Error('This team is already attached to another organization');
        conflict.statusCode = 409;
        conflict.code = 'TEAM_ORG_CONFLICT';
        throw conflict;
    }

    const updated = await prisma.team.update({
        where: { id: team.id },
        data: { organizationId: organization.id },
        include: {
            owner: { select: { id: true, name: true, email: true } },
            _count: { select: { members: true, projects: true } }
        }
    });

    await invalidateTeamMembersCaches(team.id, [userId]);
    await auditOrgAction(userId, organization.id, 'ORG_TEAM_ATTACHED', { teamId: team.id, teamName: team.name }, 'team', team.id);
    return updated;
}

export async function detachTeamFromOrg(userId, orgIdOrSlug, teamId) {
    const access = await resolveOrgAccess(orgIdOrSlug, userId);
    // The real team owner can always take their team back, member of the organization or not.
    const organizationId = access?.organization.id ?? (await prisma.organization.findFirst({
        where: { OR: [{ id: orgIdOrSlug }, { slug: orgIdOrSlug }] },
        select: { id: true }
    }))?.id;
    const team = await prisma.team.findUnique({ where: { id: teamId } });
    const attached = Boolean(team && organizationId && team.organizationId === organizationId);
    const isTeamOwner = attached && team.ownerId === userId;

    if (!isTeamOwner) {
        if (!access) throw httpError(404, 'Organization not found');
        if (!access.capabilities.canManageTeams) {
            throw httpError(403, 'Only an Organization Admin/Owner or Team Owner can detach a team', 'FORBIDDEN');
        }
        if (!attached) throw httpError(404, 'Team is not attached to this organization');
    }

    const updated = await prisma.$transaction(async (tx) => {
        // organizationId on a project or suite grants org access by itself, so it goes with the team.
        await tx.project.updateMany({ where: { teamId, organizationId }, data: { organizationId: null } });
        await tx.analysisSuite.updateMany({
            where: { organizationId, OR: [{ teamId }, { project: { teamId } }] },
            data: { organizationId: null }
        });
        return tx.team.update({ where: { id: teamId }, data: { organizationId: null } });
    });

    await invalidateTeamMembersCaches(teamId, [userId]);
    await invalidateProjectMembersCaches(null, await listOrgUserIds(organizationId));
    await auditOrgAction(userId, organizationId, 'ORG_TEAM_DETACHED', { teamId, teamName: team.name }, 'team', teamId);
    return updated;
}

/**
 * Headcount of one organization: paid people and free viewers (read-only Auditors), members plus
 * open invites. People are what the seat limit counts; viewers have their own free cap.
 */
export async function orgHeadcount(db, organizationId) {
    const openInvite = { organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } };
    // One after the other, not Promise.all: callers pass the interactive transaction `tx`, which
    // runs on a single pg client, and firing several queries at once on one client is deprecated
    // in pg 8 and removed in pg 9 (Linear ANI-8). Four small counts cost little in sequence.
    const viewerMembers = await db.organizationMember.count({ where: { organizationId, role: ORG_VIEWER_ROLE } });
    const allMembers = await db.organizationMember.count({ where: { organizationId } });
    const viewerInvites = await db.organizationInvite.count({ where: { ...openInvite, role: ORG_VIEWER_ROLE } });
    const allInvites = await db.organizationInvite.count({ where: openInvite });
    return {
        people: (allMembers - viewerMembers) + (allInvites - viewerInvites),
        viewers: viewerMembers + viewerInvites
    };
}

/** Throws when one more person (or viewer) would go over what the organization has. */
function assertRoomFor(role, { people, viewers }, seatLimit) {
    if (role === ORG_VIEWER_ROLE) {
        if (viewers >= ORG_VIEWER_CAP) {
            throw httpError(403, `This organization already has ${ORG_VIEWER_CAP} viewers, the most it includes. Remove a viewer or an open viewer invite first.`, 'VIEWER_LIMIT_REACHED');
        }
        return;
    }
    if (people >= seatLimit) {
        throw httpError(403, `Seat limit (${seatLimit}) reached for this organization. Remove a member or an open invite, or add seats from the billing page. Auditors are free viewers and do not use a seat. If your plan is set up by us, write to ${SUPPORT_EMAIL}.`, 'SEAT_LIMIT_REACHED');
    }
}

export async function createOrgInvite(userId, orgIdOrSlug, { role = 'MEMBER', email = null, expiresInDays = 7 }) {
    const { organization, capabilities } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageMembers');

    if (role === 'ADMIN' && !capabilities.canManageAdmins) {
        throw httpError(403, 'Only the organization OWNER can invite ADMIN members', 'FORBIDDEN');
    }
    if (role === 'OWNER') {
        throw httpError(400, 'Ownership cannot be invited. Use transfer-ownership instead.');
    }
    const normalizedEmail = email ? String(email).trim().toLowerCase() : null;
    if (organization.policies?.security?.restrictInvitesToDomain && organization.domain) {
        const requiredDomain = String(organization.domain).trim().toLowerCase().replace(/^@/, '');
        const emailDomain = normalizedEmail ? normalizedEmail.split('@')[1] : null;
        if (!normalizedEmail || emailDomain !== requiredDomain) {
            throw httpError(400, `Invites are restricted to verified @${requiredDomain} email addresses.`, 'INVITE_DOMAIN_RESTRICTED');
        }
    }
    // An open link is a bearer credential. Only MEMBER may be handed out that way: every other
    // role, read-only AUDITOR included, can read team-restricted projects and the audit log.
    if (role !== 'MEMBER' && !normalizedEmail) {
        throw httpError(400, `An email address is required to invite someone as ${role}`, 'INVITE_EMAIL_REQUIRED');
    }

    // People are what an organization pays for, so the seat limit applies to every organization:
    // trial, paid, hand-managed or cancelled. One with no billing row counts as the default 10.
    // Read-only Auditors are free viewers with a cap of their own and never use a seat.
    // Counting and creating happen under a lock on the organization row, so two invites sent at the
    // same moment cannot both take the last seat.
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + Number(expiresInDays || 7) * 24 * 60 * 60 * 1000);

    const invite = await prisma.$transaction(async (tx) => {
        await lockOrganizationOwner(tx, organization);
        const billing = typeof tx.organizationBilling?.findUnique === 'function'
            ? await tx.organizationBilling.findUnique({
                where: { organizationId: organization.id },
                select: { seatLimit: true }
            })
            : null;
        assertRoomFor(role, await orgHeadcount(tx, organization.id), billing?.seatLimit ?? ORG_INCLUDED_PEOPLE);

        return tx.organizationInvite.create({
            data: {
                organizationId: organization.id,
                invitedById: userId,
                email: normalizedEmail,
                role,
                tokenHash,
                expiresAt
            },
            select: {
                id: true,
                organizationId: true,
                email: true,
                role: true,
                expiresAt: true,
                createdAt: true
            }
        });
    });

    await auditOrgAction(userId, organization.id, 'ORG_INVITE_CREATED', { inviteId: invite.id, role, email: invite.email });

    return {
        invite,
        token: rawToken,
        inviteUrl: `${FRONTEND_URL()}/org/invite#${rawToken}`
    };
}

export async function revokeOrgInvite(userId, orgIdOrSlug, inviteId) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageMembers');
    const invite = await prisma.organizationInvite.findFirst({
        where: { id: inviteId, organizationId: organization.id }
    });
    if (!invite) {
        const err = new Error('Organization invite not found');
        err.statusCode = 404;
        throw err;
    }
    await prisma.organizationInvite.delete({ where: { id: invite.id } });
    await auditOrgAction(userId, organization.id, 'ORG_INVITE_REVOKED', { inviteId });
    return { revoked: true, id: inviteId };
}

export async function acceptOrgInvite(userId, rawToken) {
    const tokenHash = hashToken(rawToken);
    const invite = await prisma.organizationInvite.findUnique({
        where: { tokenHash },
        include: { organization: { select: { id: true, name: true, slug: true } } }
    });
    if (!invite || invite.revokedAt) {
        const err = new Error('Invalid or expired organization invite');
        err.statusCode = 404;
        throw err;
    }
    if (invite.acceptedAt) {
        const err = new Error('This organization invite has already been used');
        err.statusCode = 409;
        throw err;
    }
    if (new Date(invite.expiresAt) <= new Date()) {
        const err = new Error('This organization invite has expired');
        err.statusCode = 410;
        throw err;
    }

    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true }
    });
    if (invite.email && user?.email?.toLowerCase() !== invite.email.toLowerCase()) {
        const err = new Error(`This invite was issued for ${invite.email}`);
        err.statusCode = 403;
        err.code = 'EMAIL_MISMATCH';
        throw err;
    }
    // An invite is only as good as the authority of whoever issued it, as of now.
    const inviter = invite.invitedById ? await resolveOrgAccess(invite.organizationId, invite.invitedById) : null;
    const inviterStillMay = invite.role === 'ADMIN'
        ? inviter?.capabilities.canManageAdmins
        : inviter?.capabilities.canManageMembers;
    if (!inviterStillMay || invite.role === 'OWNER' || (!invite.email && invite.role !== 'MEMBER')) {
        throw httpError(403, 'This organization invite is no longer valid. Ask an administrator for a new one.', 'INVITE_NO_LONGER_VALID');
    }

    const membership = await prisma.$transaction(async (tx) => {
        const claimed = await tx.organizationInvite.updateMany({
            where: { id: invite.id, acceptedAt: null, revokedAt: null },
            data: { acceptedAt: new Date() }
        });
        if (claimed.count === 0) {
            const err = new Error('This organization invite was already accepted');
            err.statusCode = 409;
            throw err;
        }

        const existing = await tx.organizationMember.findUnique({
            where: {
                organizationId_userId: {
                    organizationId: invite.organizationId,
                    userId
                }
            }
        });
        if (existing) {
            const nextRole = (ORG_ROLE_RANK[existing.role] || 0) >= (ORG_ROLE_RANK[invite.role] || 0)
                ? existing.role
                : invite.role;
            return tx.organizationMember.update({
                where: { id: existing.id },
                data: { role: nextRole }
            });
        }
        return tx.organizationMember.create({
            data: {
                organizationId: invite.organizationId,
                userId,
                role: invite.role
            }
        });
    });

    await auditOrgAction(userId, invite.organizationId, 'ORG_INVITE_ACCEPTED', { role: membership.role });
    return {
        organization: invite.organization,
        membership
    };
}

export async function updateOrgMemberRole(userId, orgIdOrSlug, targetUserId, nextRole) {
    const { organization, capabilities } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageMembers');

    if (targetUserId === organization.ownerId) {
        const err = new Error('Cannot change the role of the organization owner');
        err.statusCode = 400;
        throw err;
    }

    const existing = await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: organization.id, userId: targetUserId } }
    });
    if (!existing) {
        const err = new Error('Organization member not found');
        err.statusCode = 404;
        throw err;
    }

    if ((existing.role === 'ADMIN' || nextRole === 'ADMIN') && !capabilities.canManageAdmins) {
        const err = new Error('Only the organization OWNER can assign or modify ADMIN roles');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const updated = await prisma.$transaction(async (tx) => {
        // Moving between viewer and person changes which allowance the member uses, so the new one
        // must have room. Counted under the organization lock, like an invite. A change that keeps
        // them in the same group never needs it.
        if ((existing.role === ORG_VIEWER_ROLE) !== (nextRole === ORG_VIEWER_ROLE)) {
            await lockOrganizationOwner(tx, organization);
            const billing = typeof tx.organizationBilling?.findUnique === 'function'
                ? await tx.organizationBilling.findUnique({ where: { organizationId: organization.id }, select: { seatLimit: true } })
                : null;
            assertRoomFor(nextRole, await orgHeadcount(tx, organization.id), billing?.seatLimit ?? ORG_INCLUDED_PEOPLE);
        }
        const member = await tx.organizationMember.update({
            where: { id: existing.id },
            data: { role: nextRole }
        });
        if (!computeOrgCapabilities(nextRole).canManageMembers) {
            await revokePendingInvitesBy(tx, organization.id, targetUserId);
        }
        return member;
    });

    await invalidateProjectMembersCaches(null, [targetUserId]);
    await auditOrgAction(userId, organization.id, 'ORG_MEMBER_ROLE_UPDATED', {
        targetUserId,
        previousRole: existing.role,
        newRole: nextRole
    });
    return updated;
}

export async function removeOrgMember(userId, orgIdOrSlug, targetUserId) {
    const { organization, capabilities } = await assertOrgAccess(orgIdOrSlug, userId, 'AUDITOR');
    const isSelfLeave = targetUserId === userId;

    if (targetUserId === organization.ownerId) {
        const err = new Error('The organization owner cannot be removed. Delete the organization or transfer ownership first.');
        err.statusCode = 400;
        throw err;
    }
    if (!isSelfLeave && !capabilities.canManageMembers) {
        const err = new Error('Insufficient permissions to remove organization members');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const existing = await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: organization.id, userId: targetUserId } }
    });
    if (!existing) {
        const err = new Error('Organization member not found');
        err.statusCode = 404;
        throw err;
    }
    if (!isSelfLeave && existing.role === 'ADMIN' && !capabilities.canManageAdmins) {
        const err = new Error('Only the organization OWNER can remove an ADMIN');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const projectsWhere = orgProjectsWhere(organization.id);
    const { ownerId, projectIds, teamIds } = await prisma.$transaction(async (tx) => {
        const ownerId = await lockOrganizationOwner(tx, organization);
        if (ownerId === targetUserId) {
            throw httpError(409, 'Organization ownership changed concurrently');
        }

        const projects = await tx.project.findMany({ where: projectsWhere, select: { id: true } });
        const authoredProjects = await tx.project.findMany({
            where: { ...projectsWhere, userId: targetUserId },
            select: { id: true }
        });
        if (authoredProjects.length > 0) {
            // Transfer solo Project.userId custody to organization owner so departing member never retains ghost access.
            await tx.project.updateMany({
                where: { id: { in: authoredProjects.map((p) => p.id) } },
                data: { userId: ownerId }
            });
        }
        await tx.knowledgeChunk?.updateMany({
            where: { userId: targetUserId, sourceAnalysis: { project: projectsWhere } },
            data: { userId: ownerId }
        });
        await tx.analysis.updateMany({
            where: { userId: targetUserId, project: projectsWhere },
            data: { userId: ownerId }
        });

        const ownedTeams = await tx.team.findMany({
            where: { organizationId: organization.id, ownerId: targetUserId },
            select: { id: true }
        });
        for (const { id: teamId } of ownedTeams) {
            await tx.team.update({ where: { id: teamId }, data: { ownerId } });
            await tx.teamMember.upsert({
                where: { teamId_userId: { teamId, userId: ownerId } },
                create: { teamId, userId: ownerId, role: 'OWNER' },
                update: { role: 'OWNER' }
            });
        }
        await tx.teamMember.deleteMany({
            where: { userId: targetUserId, team: { organizationId: organization.id } }
        });
        await tx.projectMember.deleteMany({ where: { userId: targetUserId, project: projectsWhere } });
        await revokePendingInvitesBy(tx, organization.id, targetUserId);
        await tx.organizationMember.delete({ where: { id: existing.id } });

        return { ownerId, projectIds: projects.map((p) => p.id), teamIds: ownedTeams.map((t) => t.id) };
    });

    await invalidateProjectMembersCaches(null, [userId, targetUserId, ownerId]);
    await Promise.all(teamIds.map((teamId) => invalidateTeamMembersCaches(teamId, [targetUserId, ownerId])));
    await Promise.all(projectIds.map(async (projectId) => {
        await invalidateProjectMembersCaches(projectId, [targetUserId]);
        await publishProjectRoomSignal(projectId, { type: 'access_revoked', userId: targetUserId });
    }));
    await auditOrgAction(userId, organization.id, isSelfLeave ? 'ORG_MEMBER_LEFT' : 'ORG_MEMBER_REMOVED', { targetUserId });
    return { removed: true, userId: targetUserId };
}

export async function listOrgProjects(userId, orgIdOrSlug) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'AUDITOR');
    return prisma.project.findMany({
        where: visibleOrgProjectsWhere(organization.id, userId),
        orderBy: { updatedAt: 'desc' },
        include: {
            team: { select: { id: true, name: true, slug: true } },
            _count: { select: { analyses: true, members: true } }
        }
    });
}

export async function createOrgProject(userId, orgIdOrSlug, { name, description = null, teamId = null }) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canCreateDocuments');
    if (teamId) {
        const { team } = await assertTeamAccess(teamId, userId, 'EDITOR');
        if (team.organizationId !== organization.id) {
            const err = new Error('Selected team does not belong to this organization');
            err.statusCode = 400;
            throw err;
        }
    }

    const project = await prisma.project.create({
        data: {
            name: String(name).trim(),
            description: description ? String(description).trim() : null,
            userId,
            organizationId: organization.id,
            ...(teamId ? { teamId } : {})
        },
        include: {
            team: { select: { id: true, name: true, slug: true } },
            _count: { select: { analyses: true, members: true } }
        }
    });

    await invalidateProjectMembersCaches(project.id, await listOrgUserIds(organization.id));
    await auditOrgAction(userId, organization.id, 'ORG_PROJECT_CREATED', { projectId: project.id, name: project.name }, 'project', project.id);
    return project;
}

export async function listOrgDocuments(userId, orgIdOrSlug, { category = null, suiteId = null, limit = 50 } = {}) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'AUDITOR');
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200);

    const rows = await prisma.analysis.findMany({
        where: {
            status: { not: 'DRAFT' },
            ...(category ? { documentCategory: category } : {}),
            ...(suiteId ? { suiteId } : {}),
            project: visibleOrgProjectsWhere(organization.id, userId)
        },
        orderBy: { updatedAt: 'desc' },
        take,
        select: {
            id: true,
            title: true,
            version: true,
            status: true,
            resultQuality: true,
            isFinalized: true,
            documentCategory: true,
            templateId: true,
            templateVersion: true,
            suiteId: true,
            suiteSlotKey: true,
            projectId: true,
            createdAt: true,
            updatedAt: true,
            project: { select: { id: true, name: true, teamId: true, organizationId: true } },
            baseline: { select: { state: true, approvedAt: true } }
        }
    });

    return rows.map((row) => ({
        ...row,
        organizationId: row.project?.organizationId || organization.id
    }));
}

export async function listOrgAuditLogs(userId, orgIdOrSlug, { limit = 100, action = null } = {}) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canViewAuditLogs');
    const take = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return prisma.auditLog.findMany({
        where: {
            organizationId: organization.id,
            ...(action ? { action: String(action) } : {})
        },
        orderBy: { createdAt: 'desc' },
        take,
        include: {
            user: { select: { id: true, name: true, email: true } }
        }
    });
}
