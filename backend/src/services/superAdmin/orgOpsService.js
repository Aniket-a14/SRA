import crypto from 'node:crypto';
import prisma from '../../config/prisma.js';
import { logAuditEvent } from '../../middleware/auditLogger.js';
import { truncateOpaqueId } from './logScrubber.js';
import { validateTeiUrl } from '../knowledge/embeddings/drivers.js';
import { notifyCustomerOrgActivated } from './opsNotifier.js';
import { sendCustomerEmail, setUpByHandEmail } from '../customerEmail.js';
import { ORG_INCLUDED_PEOPLE } from '../../config/orgPlan.js';

const FRONTEND_URL = () => (process.env.FRONTEND_URL || 'https://sra-xi.vercel.app').replace(/\/$/, '');
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const VALID_PLAN_TIERS = new Set(['TRIAL', 'TEAM', 'ORGANIZATION', 'ENTERPRISE']);
const VALID_SERVER_REGIONS = new Set(['US', 'INDIA', 'EU', 'APAC']);
const VALID_BILLING_STATUSES = new Set(['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'MANUAL']);
const VALID_ONBOARDING_STATUSES = new Set(['NEEDS_SETUP', 'IN_PROGRESS', 'ACTIVE', 'SUSPENDED']);

function extractReadinessFromPolicies(policies) {
    const emb = policies && typeof policies === 'object' && policies.embeddings && typeof policies.embeddings === 'object'
        ? policies.embeddings
        : {};
    return {
        embeddingsMode: String(emb.mode || 'lexical_only'),
        provisioningStatus: String(emb.provisioningStatus || 'PENDING_DEDICATED_TEI'),
        hasOpsManagedTei: Boolean(emb.opsManagedTeiUrl),
        hasPrivateTei: Boolean(emb.privateTeiUrl),
        serverMarkedReady: Boolean(emb.serverReadyAt),
        serverWorkStarted: Boolean(emb.serverWorkStartedAt)
    };
}

/**
 * Lists strict zero-content organization billing & setup readiness records for Super Admins.
 * Never selects or returns organization names, emails, documents, projects, prompts, or API keys.
 */
export async function listOrgOnboardingOps({ db = prisma } = {}) {
    const rows = await db.organization.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
            id: true,
            slug: true,
            createdAt: true,
            updatedAt: true,
            policies: true,
            billing: {
                select: {
                    planTier: true,
                    status: true,
                    billingCycle: true,
                    seatLimit: true,
                    dedicatedServerRegion: true,
                    currentPeriodEnd: true,
                    trialEndsAt: true,
                    onboardingStatus: true,
                    opsNotes: true,
                    opsContactEmail: true,
                    intakeJson: true,
                    intakeSubmittedAt: true,
                    estimatedReadyAt: true,
                    activatedAt: true,
                    updatedAt: true
                }
            },
            quoteRequests: {
                where: { status: 'OPEN' },
                orderBy: { createdAt: 'desc' },
                take: 1,
                select: { cycle: true, people: true, serverRegion: true, totalCents: true, contactEmail: true, note: true, createdAt: true }
            },
            _count: {
                select: {
                    // Paid people only: read-only Auditors are free viewers and never use a seat.
                    members: { where: { role: { not: 'AUDITOR' } } },
                    invites: { where: { role: { not: 'AUDITOR' } } },
                    providerKeys: true,
                    teams: true,
                    projects: true
                }
            }
        }
    });

    const organizations = rows.map((org) => {
        const billing = org.billing || {
            planTier: 'TRIAL',
            status: 'TRIALING',
            billingCycle: null,
            seatLimit: ORG_INCLUDED_PEOPLE,
            dedicatedServerRegion: null,
            currentPeriodEnd: null,
            onboardingStatus: 'NEEDS_SETUP',
            opsNotes: null,
            updatedAt: org.updatedAt
        };
        const readiness = extractReadinessFromPolicies(org.policies);
        const membersCount = org._count?.members ?? 0;
        const invitesCount = org._count?.invites ?? 0;
        const hasProviderKey = (org._count?.providerKeys ?? 0) > 0;

        return {
            id: org.id,
            orgRef: truncateOpaqueId(org.id, 8),
            slug: org.slug,
            createdAt: org.createdAt instanceof Date ? org.createdAt.toISOString() : org.createdAt,
            billing: {
                planTier: billing.planTier,
                status: billing.status,
                billingCycle: billing.billingCycle || null,
                seatLimit: billing.seatLimit,
                dedicatedServerRegion: billing.dedicatedServerRegion || null,
                currentPeriodEnd:
                    billing.currentPeriodEnd instanceof Date
                        ? billing.currentPeriodEnd.toISOString()
                        : (billing.currentPeriodEnd || null),
                trialEndsAt:
                    billing.trialEndsAt instanceof Date
                        ? billing.trialEndsAt.toISOString()
                        : (billing.trialEndsAt || null),
                onboardingStatus: billing.onboardingStatus,
                opsNotes: billing.opsNotes || null,
                opsContactEmail: billing.opsContactEmail || null,
                intakeSubmittedAt: billing.intakeSubmittedAt instanceof Date
                    ? billing.intakeSubmittedAt.toISOString()
                    : (billing.intakeSubmittedAt || null),
                estimatedReadyAt: billing.estimatedReadyAt instanceof Date
                    ? billing.estimatedReadyAt.toISOString()
                    : (billing.estimatedReadyAt || null),
                activatedAt: billing.activatedAt instanceof Date
                    ? billing.activatedAt.toISOString()
                    : (billing.activatedAt || null),
                intake: billing.intakeJson || null
            },
            // Only while the organization still has no plan: once paid or set up by hand it is answered.
            quoteRequest: org.quoteRequests?.[0] && !['ACTIVE', 'MANUAL'].includes(billing.status)
                ? {
                    ...org.quoteRequests[0],
                    createdAt: org.quoteRequests[0].createdAt instanceof Date ? org.quoteRequests[0].createdAt.toISOString() : org.quoteRequests[0].createdAt
                }
                : null,
            readiness: {
                hasProviderKey,
                ...readiness,
                membersCount,
                invitesCount,
                teamsCount: org._count?.teams ?? 0,
                projectsCount: org._count?.projects ?? 0
            }
        };
    });

    const summary = {
        total: organizations.length,
        needsSetup: organizations.filter((o) => o.billing.onboardingStatus === 'NEEDS_SETUP').length,
        inProgress: organizations.filter((o) => o.billing.onboardingStatus === 'IN_PROGRESS').length,
        paidActive: organizations.filter((o) => o.billing.status === 'ACTIVE').length,
        pastDue: organizations.filter((o) => o.billing.status === 'PAST_DUE').length,
        noProviderKeys: organizations.filter((o) => !o.readiness.hasProviderKey).length
    };

    return {
        checkedAt: new Date().toISOString(),
        summary,
        organizations
    };
}

/**
 * Updates billing tier, seat limit, onboarding status, or non-PII ops notes for an organization.
 */
export async function updateOrgBillingOps({
    orgId,
    patch = {},
    actorUserId,
    ipAddress = null,
    userAgent = null,
    db = prisma
}) {
    const org = await db.organization.findUnique({
        where: { id: orgId },
        select: { id: true, slug: true, policies: true, billing: { select: { onboardingStatus: true, opsContactEmail: true, intakeJson: true, status: true, dodoSubscriptionId: true, activatedAt: true } } }
    });
    if (!org) {
        const err = new Error('Organization not found');
        err.statusCode = 404;
        throw err;
    }

    const previousOnboardingStatus = org.billing?.onboardingStatus || 'NEEDS_SETUP';

    const updateData = {};
    if (patch.planTier !== undefined) {
        const val = String(patch.planTier).toUpperCase();
        if (!VALID_PLAN_TIERS.has(val)) {
            const err = new Error('Invalid planTier');
            err.statusCode = 400;
            throw err;
        }
        updateData.planTier = val;
    }
    if (patch.status !== undefined) {
        const val = String(patch.status).toUpperCase();
        if (!VALID_BILLING_STATUSES.has(val)) {
            const err = new Error('Invalid billing status');
            err.statusCode = 400;
            throw err;
        }
        updateData.status = val;
    }
    if (patch.onboardingStatus !== undefined) {
        const val = String(patch.onboardingStatus).toUpperCase();
        if (!VALID_ONBOARDING_STATUSES.has(val)) {
            const err = new Error('Invalid onboarding status');
            err.statusCode = 400;
            throw err;
        }
        updateData.onboardingStatus = val;
    }
    if (patch.seatLimit !== undefined) {
        const seats = Number(patch.seatLimit);
        if (!Number.isInteger(seats) || seats < 1 || seats > 10000) {
            const err = new Error('seatLimit must be an integer between 1 and 10000');
            err.statusCode = 400;
            throw err;
        }
        updateData.seatLimit = seats;
    }
    if (patch.dedicatedServerRegion !== undefined) {
        const region = patch.dedicatedServerRegion ? String(patch.dedicatedServerRegion).toUpperCase() : null;
        if (region !== null && !VALID_SERVER_REGIONS.has(region)) {
            const err = new Error('Invalid dedicatedServerRegion');
            err.statusCode = 400;
            throw err;
        }
        updateData.dedicatedServerRegion = region;
    }
    if (patch.billingCycle !== undefined) {
        updateData.billingCycle = patch.billingCycle ? String(patch.billingCycle).trim().slice(0, 24) : null;
    }
    if (patch.opsNotes !== undefined) {
        updateData.opsNotes = patch.opsNotes ? String(patch.opsNotes).trim().slice(0, 240) : null;
    }

    if (patch.trialEndsAt !== undefined) {
        const end = patch.trialEndsAt ? new Date(patch.trialEndsAt) : null;
        if (end && Number.isNaN(end.getTime())) {
            const err = new Error('trialEndsAt must be a valid date');
            err.statusCode = 400;
            throw err;
        }
        updateData.trialEndsAt = end;
    }

    const isTransitioningToActive = updateData.onboardingStatus === 'ACTIVE' && previousOnboardingStatus !== 'ACTIVE';
    if (isTransitioningToActive) {
        updateData.activatedAt = new Date();
    }
    // Switching an organization to hand-managed starts its yearly review clock, even when its
    // onboarding was already ACTIVE (or it never had a billing row, so its age says nothing).
    // An organization with no billing row is created as MANUAL by the upsert below, so it counts too.
    const effectiveStatus = updateData.status ?? (org.billing ? undefined : 'MANUAL');
    if (!updateData.activatedAt && effectiveStatus === 'MANUAL' && org.billing?.status !== 'MANUAL' && !org.billing?.activatedAt) {
        updateData.activatedAt = new Date();
    }

    const billing = await db.organizationBilling.upsert({
        where: { organizationId: org.id },
        create: {
            organizationId: org.id,
            planTier: updateData.planTier || 'TRIAL',
            status: updateData.status || 'MANUAL',
            seatLimit: updateData.seatLimit ?? ORG_INCLUDED_PEOPLE,
            ...(updateData.dedicatedServerRegion !== undefined ? { dedicatedServerRegion: updateData.dedicatedServerRegion } : {}),
            onboardingStatus: updateData.onboardingStatus || 'ACTIVE',
            billingCycle: updateData.billingCycle ?? null,
            opsNotes: updateData.opsNotes ?? null,
            ...(updateData.trialEndsAt !== undefined ? { trialEndsAt: updateData.trialEndsAt } : {}),
            ...(updateData.activatedAt ? { activatedAt: updateData.activatedAt } : {})
        },
        update: updateData
    });

    // "The server is already set up": the customer's pages call it ready from now on, whether or
    // not its address has been saved yet. Unticking takes the mark off again.
    // "Work started": our team has begun on the server. From then on the setup fee is no longer
    // refundable (Terms section 6), so the moment is recorded, not inferred.
    let serverMarkedReady = extractReadinessFromPolicies(org.policies).serverMarkedReady;
    const prevEmbeddings = org.policies && typeof org.policies === 'object' && org.policies.embeddings && typeof org.policies.embeddings === 'object'
        ? org.policies.embeddings
        : {};
    const wasWorkStarted = Boolean(prevEmbeddings.serverWorkStartedAt);
    const wantReady = patch.dedicatedServerReady === undefined ? serverMarkedReady : patch.dedicatedServerReady === true;
    const wantWorkStarted = patch.dedicatedServerWorkStarted === undefined ? wasWorkStarted : patch.dedicatedServerWorkStarted === true;
    if (wantReady !== serverMarkedReady || wantWorkStarted !== wasWorkStarted) {
        const basePolicies = org.policies && typeof org.policies === 'object' ? { ...org.policies } : {};
        const { serverReadyAt, serverWorkStartedAt, ...embeddings } = prevEmbeddings;
        await db.organization.update({
            where: { id: org.id },
            data: {
                policies: {
                    ...basePolicies,
                    embeddings: {
                        ...embeddings,
                        // Keep the original time when the box stays ticked.
                        ...(wantReady ? { serverReadyAt: serverReadyAt || new Date().toISOString() } : {}),
                        ...(wantWorkStarted ? { serverWorkStartedAt: serverWorkStartedAt || new Date().toISOString() } : {})
                    }
                }
            }
        });
        serverMarkedReady = wantReady;
    }

    if (isTransitioningToActive && billing?.opsContactEmail) {
        const readiness = extractReadinessFromPolicies(org.policies);
        void notifyCustomerOrgActivated({
            toEmail: billing.opsContactEmail,
            orgName: org.billing?.intakeJson?.organizationName || org.slug,
            orgSlug: org.slug,
            planTier: billing.planTier,
            seatLimit: billing.seatLimit,
            dedicatedTeiReady: readiness.hasOpsManagedTei || readiness.hasPrivateTei
        });
    }

    await logAuditEvent({
        userId: actorUserId,
        organizationId: org.id,
        action: 'PLATFORM_OPS_ORG_BILLING_UPDATED',
        resource: 'OrganizationBilling',
        resourceId: org.id,
        ipAddress,
        userAgent,
        status: 'success',
        metadata: {
            orgSlug: org.slug,
            planTier: billing.planTier,
            status: billing.status,
            seatLimit: billing.seatLimit,
            dedicatedServerRegion: billing.dedicatedServerRegion || null,
            onboardingStatus: billing.onboardingStatus,
            ...(patch.opsNotes ? { note: String(patch.opsNotes).trim().slice(0, 240) } : {})
        }
    });

    // A plan set by hand never follows Dodo again, so a live subscription still on the organization
    // keeps charging the customer for a plan they now have through us. Say so at once.
    const hadLiveSubscription = org.billing?.dodoSubscriptionId
        && ['ACTIVE', 'PAST_DUE'].includes(org.billing.status);
    const warning = billing.status === 'MANUAL' && hadLiveSubscription
        ? `This organization still has Dodo subscription ${org.billing.dodoSubscriptionId}. Cancel it in Dodo, or the customer keeps paying through Dodo for a plan you now manage by hand.`
        : null;

    // Only when ops asked for it, and only to the address they typed: nothing is read from an account.
    let confirmation = null;
    if (patch.confirmationEmail) {
        const mail = setUpByHandEmail({
            kind: 'org',
            orgSlug: org.slug,
            people: billing.seatLimit,
            billingCycle: billing.billingCycle,
            serverRegion: billing.dedicatedServerRegion,
            serverReady: serverMarkedReady || extractReadinessFromPolicies(org.policies).hasOpsManagedTei
        });
        const result = await sendCustomerEmail({ to: patch.confirmationEmail, ...mail });
        confirmation = { sent: result.sent, ...(result.sent ? {} : { reason: result.reason }) };
    }

    return { organizationId: org.id, slug: org.slug, billing, serverMarkedReady, ...(confirmation ? { confirmation } : {}), ...(warning ? { warning } : {}) };
}

/**
 * Validates and saves an ops-managed TEI URL into Organization.policies.embeddings
 * without reading or mutating any document or analysis content.
 */
export async function provisionOrgTeiOps({
    orgId,
    opsManagedTeiUrl,
    teiModelName = null,
    actorUserId,
    ipAddress = null,
    userAgent = null,
    db = prisma
}) {
    const org = await db.organization.findUnique({
        where: { id: orgId },
        select: { id: true, slug: true, policies: true }
    });
    if (!org) {
        const err = new Error('Organization not found');
        err.statusCode = 404;
        throw err;
    }

    const rawUrl = opsManagedTeiUrl ? String(opsManagedTeiUrl).trim() : '';
    let validatedUrl = null;
    if (rawUrl) {
        try {
            validatedUrl = await validateTeiUrl(rawUrl, {
                allowInternal: process.env.ALLOW_PRIVATE_NETWORK_TEI_URLS === 'true'
            });
        } catch (err) {
            const bad = new Error(err.message);
            bad.statusCode = 400;
            bad.code = 'INVALID_TEI_URL';
            throw bad;
        }
    }

    const basePolicies = org.policies && typeof org.policies === 'object' ? { ...org.policies } : {};
    const prevEmb = basePolicies.embeddings && typeof basePolicies.embeddings === 'object'
        ? { ...basePolicies.embeddings }
        : {};

    const nextMode = validatedUrl && (!prevEmb.mode || prevEmb.mode === 'lexical_only')
        ? 'zero_third_party_tei'
        : (prevEmb.mode || 'lexical_only');

    const nextStatus = validatedUrl || prevEmb.privateTeiUrl || nextMode === 'org_byok_openai' || nextMode === 'org_byok_gemini' || nextMode === 'platform_hybrid'
        ? 'ACTIVE'
        : 'PENDING_DEDICATED_TEI';

    const nextPolicies = {
        ...basePolicies,
        embeddings: {
            ...prevEmb,
            mode: nextMode,
            opsManagedTeiUrl: validatedUrl,
            provisioningStatus: nextStatus,
            ...(teiModelName ? { teiModelName: String(teiModelName).trim().slice(0, 120) } : {}),
            ...(validatedUrl ? { provisionedAt: new Date().toISOString() } : {})
        }
    };

    await db.organization.update({
        where: { id: org.id },
        data: { policies: nextPolicies }
    });

    await logAuditEvent({
        userId: actorUserId,
        organizationId: org.id,
        action: 'PLATFORM_OPS_ORG_TEI_PROVISIONED',
        resource: 'Organization',
        resourceId: org.id,
        ipAddress,
        userAgent,
        status: 'success',
        metadata: {
            orgSlug: org.slug,
            hasOpsManagedTei: Boolean(validatedUrl),
            provisioningStatus: nextStatus
        }
    });

    return {
        organizationId: org.id,
        slug: org.slug,
        readiness: extractReadinessFromPolicies(nextPolicies)
    };
}

/**
 * Generates a short-lived (48h) hashed ADMIN recovery/setup invite link for an org
 * using an email supplied by the operator (e.g. from support), never reading user emails from DB.
 */
export async function createOrgSetupInviteOps({
    orgId,
    email,
    actorUserId,
    ipAddress = null,
    userAgent = null,
    db = prisma
}) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
        const err = new Error('A valid recipient email address is required for setup invite');
        err.statusCode = 400;
        throw err;
    }

    const org = await db.organization.findUnique({
        where: { id: orgId },
        select: { id: true, slug: true, ownerId: true }
    });
    if (!org) {
        const err = new Error('Organization not found');
        err.statusCode = 404;
        throw err;
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

    const invite = await db.organizationInvite.create({
        data: {
            organizationId: org.id,
            invitedById: org.ownerId,
            email: normalizedEmail,
            role: 'ADMIN',
            tokenHash,
            expiresAt
        },
        select: {
            id: true,
            role: true,
            expiresAt: true
        }
    });

    await logAuditEvent({
        userId: actorUserId,
        organizationId: org.id,
        action: 'PLATFORM_OPS_ORG_SETUP_INVITE_CREATED',
        resource: 'OrganizationInvite',
        resourceId: invite.id,
        ipAddress,
        userAgent,
        status: 'success',
        metadata: { orgSlug: org.slug, role: 'ADMIN' }
    });

    return {
        inviteId: invite.id,
        orgSlug: org.slug,
        role: invite.role,
        expiresAt: invite.expiresAt.toISOString(),
        inviteUrl: `${FRONTEND_URL()}/org/invite#${rawToken}`
    };
}
