import prisma from '../config/prisma.js';
import { auditOrgAction } from '../middleware/auditLogger.js';
import { decryptData } from '../utils/dataEncryption.js';
import { assertOrgAccess, assertOrgCapability } from '../utils/ownership.js';
import { validateTeiUrl } from './knowledge/embeddings/drivers.js';
import { resolveUpdatedOrgPolicies, sanitizeOrgPolicies } from './orgService.js';
import { notifyPlatformOps } from './superAdmin/opsNotifier.js';

const SLA_HOURS = 48;
const TEI_TEST_TIMEOUT_MS = 5000;

const httpError = (statusCode, message, code = null) =>
    Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });

const teamSlugify = (name) =>
    String(name || '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48) || 'team';

export async function getOrgOnboardingState(userId, orgIdOrSlug) {
    const { organization, capabilities } = await assertOrgAccess(orgIdOrSlug, userId, 'AUDITOR');

    const [orgRow, sharedKeysCount, templatesCount, teamsCount, customTemplates] = await Promise.all([
        prisma.organization.findUnique({
            where: { id: organization.id },
            select: {
                id: true,
                name: true,
                slug: true,
                domain: true,
                policies: true,
                billing: {
                    select: {
                        planTier: true,
                        status: true,
                        seatLimit: true,
                        onboardingStatus: true,
                        opsContactEmail: true,
                        intakeJson: true,
                        intakeSubmittedAt: true,
                        estimatedReadyAt: true,
                        activatedAt: true
                    }
                }
            }
        }),
        typeof prisma.orgProviderKey?.count === 'function'
            ? prisma.orgProviderKey.count({ where: { organizationId: organization.id, isActive: true } })
            : Promise.resolve(0),
        typeof prisma.documentTemplate?.count === 'function'
            ? prisma.documentTemplate.count({ where: { organizationId: organization.id, archivedAt: null } })
            : Promise.resolve(0),
        typeof prisma.team?.count === 'function'
            ? prisma.team.count({ where: { organizationId: organization.id } })
            : Promise.resolve(0),
        typeof prisma.documentTemplate?.findMany === 'function'
            ? prisma.documentTemplate.findMany({
                where: { organizationId: organization.id, archivedAt: null },
                orderBy: { createdAt: 'desc' },
                select: { id: true, name: true, category: true, version: true, slug: true }
            })
            : Promise.resolve([])
    ]);

    const safePolicies = sanitizeOrgPolicies(orgRow?.policies || {});
    const billing = orgRow?.billing || {
        planTier: 'TRIAL',
        status: 'TRIALING',
        seatLimit: 10,
        onboardingStatus: 'NEEDS_SETUP',
        opsContactEmail: null,
        intakeJson: null,
        intakeSubmittedAt: null,
        estimatedReadyAt: null,
        activatedAt: null
    };

    const emb = safePolicies?.embeddings || {};
    return {
        organizationId: orgRow?.id || organization.id,
        slug: orgRow?.slug || organization.slug,
        onboardingStatus: billing.onboardingStatus || 'NEEDS_SETUP',
        planTier: billing.planTier || 'TRIAL',
        billingStatus: billing.status || 'TRIALING',
        seatLimit: billing.seatLimit ?? 10,
        intakeSubmittedAt: billing.intakeSubmittedAt instanceof Date
            ? billing.intakeSubmittedAt.toISOString()
            : (billing.intakeSubmittedAt || null),
        estimatedReadyAt: billing.estimatedReadyAt instanceof Date
            ? billing.estimatedReadyAt.toISOString()
            : (billing.estimatedReadyAt || null),
        activatedAt: billing.activatedAt instanceof Date
            ? billing.activatedAt.toISOString()
            : (billing.activatedAt || null),
        ...(capabilities.canManagePolicies
            ? {
                opsContactEmail: billing.opsContactEmail || null,
                intake: billing.intakeJson || null
            }
            : {}),
        customTemplates,
        readiness: {
            hasSharedKey: sharedKeysCount > 0,
            sharedKeysCount,
            embeddingsMode: emb.mode || 'lexical_only',
            teiProvisioned: Boolean(emb.privateTeiUrl || emb.opsManagedTeiUrl),
            templatesCount,
            teamsCount,
            domainLocked: Boolean(safePolicies?.security?.restrictInvitesToDomain && orgRow?.domain)
        }
    };
}

export async function submitOrgOnboarding(userId, orgIdOrSlug, payload = {}) {
    const { organization, role } = await assertOrgCapability(orgIdOrSlug, userId, 'canManagePolicies');

    if (payload.defaultTemplateId && typeof prisma.documentTemplate?.findUnique === 'function') {
        const tpl = await prisma.documentTemplate.findUnique({
            where: { id: payload.defaultTemplateId },
            select: { id: true, organizationId: true, archivedAt: true }
        });
        if (!tpl || tpl.archivedAt || tpl.organizationId !== organization.id) {
            throw httpError(400, 'Selected default template does not belong to this organization.', 'INVALID_DEFAULT_TEMPLATE');
        }
    }

    const incomingPolicies = {
        complianceProfile: payload.complianceProfile,
        region: payload.region,
        idPrefix: payload.idPrefix ? String(payload.idPrefix).trim().toUpperCase().slice(0, 16) : undefined,
        preferredProviders: payload.preferredProviders,
        requireOrgProviderKeys: Boolean(payload.requireOrgProviderKeys),
        pinnedFormatIds: payload.pinnedFormatIds,
        defaultFormatId: payload.defaultFormatId || payload.pinnedFormatIds?.[0] || organization.policies?.defaultFormatId || 'ieee830',
        defaultTemplateId: payload.defaultTemplateId ?? null,
        defaultSuiteBlueprintId: payload.defaultSuiteBlueprintId ?? null,
        ...(payload.baselineRulesByCategory ? { baselineRulesByCategory: payload.baselineRulesByCategory } : {}),
        security: {
            ...(organization.policies?.security || {}),
            restrictInvitesToDomain: Boolean(payload.restrictInvitesToDomain),
            watermarkExports: Boolean(payload.watermarkExports),
            confidentialityLabel: payload.confidentialityLabel ? String(payload.confidentialityLabel).trim() : null,
            ssoRequested: Boolean(payload.ssoRequested),
            ipAllowlistNotes: payload.ipAllowlistNotes ? String(payload.ipAllowlistNotes).trim() : null
        },
        embeddings: {
            mode: payload.indexingMode,
            ...(payload.privateTeiUrl !== undefined ? { privateTeiUrl: payload.privateTeiUrl } : {}),
            ...(payload.privateTeiToken ? { privateTeiToken: payload.privateTeiToken } : {}),
            ...(payload.clearPrivateTeiToken ? { clearPrivateTeiToken: true } : {}),
            allowThirdPartyEmbeddings: payload.indexingMode === 'platform_hybrid' || payload.indexingMode === 'org_byok_openai'
        }
    };

    const { mergedPolicies } = await resolveUpdatedOrgPolicies(organization.policies || {}, incomingPolicies);
    if (payload.needsDedicatedTei && !mergedPolicies?.embeddings?.opsManagedTeiUrl && !mergedPolicies?.embeddings?.privateTeiUrl) {
        mergedPolicies.embeddings.provisioningStatus = 'PENDING_DEDICATED_TEI';
    }

    const customTemplates = typeof prisma.documentTemplate?.findMany === 'function'
        ? await prisma.documentTemplate.findMany({
            where: { organizationId: organization.id, archivedAt: null },
            orderBy: { createdAt: 'desc' },
            select: { id: true, name: true, slug: true, category: true, version: true, specJson: true }
        })
        : [];

    const createdTeams = [];
    const requestedTeams = [...new Set((payload.starterTeams || []).map((t) => String(t || '').trim()).filter((t) => t.length >= 2))];
    if (requestedTeams.length > 0 && typeof prisma.team?.findMany === 'function') {
        const existingTeams = await prisma.team.findMany({
            where: { organizationId: organization.id },
            select: { name: true }
        });
        const existingLower = new Set(existingTeams.map((t) => t.name.trim().toLowerCase()));
        for (const teamName of requestedTeams) {
            if (existingLower.has(teamName.toLowerCase())) continue;
            const slugCandidate = `${teamSlugify(teamName)}-${organization.slug.slice(0, 12)}`;
            const team = await prisma.team.create({
                data: {
                    name: teamName,
                    slug: `${slugCandidate}-${Date.now().toString(36).slice(-4)}`,
                    ownerId: userId,
                    organizationId: organization.id,
                    members: { create: { userId, role: 'OWNER' } }
                },
                select: { id: true, name: true, slug: true }
            });
            createdTeams.push(team);
            existingLower.add(teamName.toLowerCase());
        }
    }

    const submittedAt = new Date();
    const estimatedReadyAt = new Date(submittedAt.getTime() + SLA_HOURS * 60 * 60 * 1000);
    const opsContactEmail = String(payload.opsContactEmail).trim().toLowerCase();

    const intakeJson = {
        organizationName: payload.organizationName ? String(payload.organizationName).trim() : organization.name,
        domain: payload.domain !== undefined
            ? (payload.domain ? String(payload.domain).trim().toLowerCase() : null)
            : (organization.domain || null),
        complianceProfile: payload.complianceProfile,
        region: payload.region,
        preferredProviders: payload.preferredProviders,
        requireOrgProviderKeys: Boolean(payload.requireOrgProviderKeys),
        requestedIndexingMode: payload.indexingMode,
        needsDedicatedTei: Boolean(payload.needsDedicatedTei),
        hasPrivateTeiUrl: Boolean(mergedPolicies?.embeddings?.privateTeiUrl),
        networkNotes: payload.networkNotes ? String(payload.networkNotes).trim() : null,
        pinnedFormatIds: payload.pinnedFormatIds,
        defaultFormatId: mergedPolicies.defaultFormatId,
        defaultTemplateId: mergedPolicies.defaultTemplateId || null,
        defaultSuiteBlueprintId: mergedPolicies.defaultSuiteBlueprintId || null,
        customTemplates: customTemplates.map((t) => ({
            id: t.id,
            name: t.name,
            slug: t.slug,
            category: t.category,
            version: t.version,
            sectionCount: Array.isArray(t.specJson?.sections) ? t.specJson.sections.length : 0,
            formatSpecJson: t.specJson || null
        })),
        security: {
            restrictInvitesToDomain: Boolean(payload.restrictInvitesToDomain),
            watermarkExports: Boolean(payload.watermarkExports),
            confidentialityLabel: payload.confidentialityLabel ? String(payload.confidentialityLabel).trim() : null,
            ssoRequested: Boolean(payload.ssoRequested),
            ipAllowlistNotes: payload.ipAllowlistNotes ? String(payload.ipAllowlistNotes).trim() : null
        },
        starterTeams: requestedTeams,
        submittedByRole: role
    };

    const [, billing] = await prisma.$transaction([
        prisma.organization.update({
            where: { id: organization.id },
            data: {
                ...(payload.organizationName ? { name: String(payload.organizationName).trim() } : {}),
                ...(payload.domain !== undefined ? { domain: payload.domain ? String(payload.domain).trim().toLowerCase() : null } : {}),
                policies: mergedPolicies
            }
        }),
        prisma.organizationBilling.upsert({
            where: { organizationId: organization.id },
            create: {
                organizationId: organization.id,
                planTier: 'TRIAL',
                status: 'TRIALING',
                seatLimit: 10,
                onboardingStatus: 'IN_PROGRESS',
                opsContactEmail,
                intakeJson,
                intakeSubmittedAt: submittedAt,
                estimatedReadyAt
            },
            update: {
                onboardingStatus: 'IN_PROGRESS',
                opsContactEmail,
                intakeJson,
                intakeSubmittedAt: submittedAt,
                estimatedReadyAt
            }
        })
    ]);

    await auditOrgAction(userId, organization.id, 'ORG_ONBOARDING_SUBMITTED', {
        region: payload.region,
        complianceProfile: payload.complianceProfile,
        indexingMode: payload.indexingMode,
        needsDedicatedTei: Boolean(payload.needsDedicatedTei),
        preferredProviders: payload.preferredProviders,
        customTemplatesCount: customTemplates.length,
        createdTeamsCount: createdTeams.length
    });

    void notifyPlatformOps({
        eventType: 'ORG_ONBOARDING_SUBMITTED',
        summary: `Onboarding setup submitted for ${organization.slug} (24-48h provisioning SLA)`,
        fields: {
            orgSlug: organization.slug,
            orgName: intakeJson.organizationName,
            domain: intakeJson.domain || 'none',
            setupContact: opsContactEmail,
            planTier: billing.planTier,
            billingStatus: billing.status,
            region: payload.region,
            complianceProfile: payload.complianceProfile,
            preferredProviders: payload.preferredProviders.join(', '),
            requireOrgProviderKeys: Boolean(payload.requireOrgProviderKeys),
            indexingMode: payload.indexingMode,
            needsDedicatedTei: Boolean(payload.needsDedicatedTei),
            pinnedStandards: payload.pinnedFormatIds.join(', '),
            customTemplates: customTemplates.map((t) => `${t.name} (${t.category})`).join(', ') || 'none',
            ssoRequested: Boolean(payload.ssoRequested),
            domainRestrictedInvites: Boolean(payload.restrictInvitesToDomain),
            starterTeams: requestedTeams.join(', ') || 'none',
            estimatedReadyAt: estimatedReadyAt.toISOString()
        }
    });

    return {
        onboardingStatus: billing.onboardingStatus,
        intakeSubmittedAt: submittedAt.toISOString(),
        estimatedReadyAt: estimatedReadyAt.toISOString(),
        intake: intakeJson,
        createdTeams
    };
}

export async function testOrgTeiConnection(
    userId,
    orgIdOrSlug,
    { url = null, token = null, fetchImpl = fetch } = {}
) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canManagePolicies');
    const emb = organization.policies?.embeddings || {};

    let targetUrl = url ? String(url).trim() : null;
    let isOpsManaged = false;
    if (!targetUrl) {
        if (emb.privateTeiUrl) {
            targetUrl = emb.privateTeiUrl;
        } else if (emb.opsManagedTeiUrl) {
            targetUrl = emb.opsManagedTeiUrl;
            isOpsManaged = true;
        }
    }
    if (!targetUrl) {
        throw httpError(400, 'Enter or save an indexing server URL before testing connectivity.', 'TEI_URL_MISSING');
    }

    const allowInternal = isOpsManaged && process.env.ALLOW_PRIVATE_NETWORK_TEI_URLS === 'true';
    let validatedUrl;
    try {
        validatedUrl = await validateTeiUrl(targetUrl, { allowInternal });
    } catch (err) {
        throw httpError(400, err.message, 'INVALID_TEI_URL');
    }

    let authToken = token ? String(token).trim() : null;
    if (!authToken && !isOpsManaged && emb.encryptedTeiToken) {
        try {
            authToken = decryptData(emb.encryptedTeiToken);
        } catch {
            authToken = null;
        }
    }

    const base = validatedUrl.replace(/\/$/, '');
    const headers = authToken ? { Authorization: `Bearer ${authToken}` } : {};
    const started = Date.now();
    let lastStatus = null;

    for (const probePath of ['/health', '/info']) {
        try {
            const res = await fetchImpl(`${base}${probePath}`, {
                method: 'GET',
                headers,
                signal: AbortSignal.timeout(TEI_TEST_TIMEOUT_MS)
            });
            lastStatus = res.status;
            if (res.ok) {
                return {
                    reachable: true,
                    httpStatus: res.status,
                    latencyMs: Date.now() - started,
                    endpointHost: new URL(validatedUrl).hostname
                };
            }
        } catch {
            // Try fallback path
        }
    }

    return {
        reachable: false,
        httpStatus: lastStatus,
        latencyMs: Date.now() - started,
        endpointHost: new URL(validatedUrl).hostname
    };
}
