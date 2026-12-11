import prisma from '../config/prisma.js';
import { getFormat } from '../formats/index.js';
import { auditOrgAction } from '../middleware/auditLogger.js';
import { decryptData } from '../utils/dataEncryption.js';
import { assertOrgAccess, assertOrgCapability } from '../utils/ownership.js';
import { validateTeiUrl } from './knowledge/embeddings/drivers.js';
import { ingestBriefArtifact } from './ingestService.js';
import { resolveUpdatedOrgPolicies, sanitizeOrgPolicies } from './orgService.js';
import { notifyPlatformOps } from './superAdmin/opsNotifier.js';
import { ORG_INCLUDED_PEOPLE } from '../config/orgPlan.js';

const SLA_HOURS = 48;
const TEI_TEST_TIMEOUT_MS = 5000;

export const COMPLIANCE_PROFILE_DEFAULTS = Object.freeze({
    'GxP / 21 CFR Part 11': {
        pinnedFormatIds: ['urs', 'frs', 'dsw', 'part11-assessment', 'iq', 'oq', 'pq', 'rtm'],
        defaultFormatId: 'urs',
        defaultSuiteBlueprintId: 'gamp5-validation',
        starterFormatIds: ['urs', 'frs', 'dsw', 'part11-assessment']
    },
    'ISO/IEC/IEEE 29148 Enterprise': {
        pinnedFormatIds: ['iso29148', 'urs', 'dsw', 'hld', 'master-test-plan', 'rtm'],
        defaultFormatId: 'iso29148',
        defaultSuiteBlueprintId: 'v-model',
        starterFormatIds: ['urs', 'iso29148', 'dsw']
    },
    'HIPAA / MedTech': {
        pinnedFormatIds: ['urs', 'iec62304-srs', 'dsw', 'fmea-risk', 'part11-assessment', 'oq', 'rtm'],
        defaultFormatId: 'iec62304-srs',
        defaultSuiteBlueprintId: 'medtech-iec62304',
        starterFormatIds: ['urs', 'iec62304-srs', 'dsw', 'fmea-risk']
    },
    'SOC 2 SaaS': {
        pinnedFormatIds: ['brd', 'soc2-security', 'hld', 'threat-model', 'api-contract', 'master-test-plan'],
        defaultFormatId: 'soc2-security',
        defaultSuiteBlueprintId: 'soc2-security-suite',
        starterFormatIds: ['brd', 'soc2-security', 'threat-model']
    },
    'Agile Product': {
        pinnedFormatIds: ['brd', 'agile-prd', 'api-contract', 'adr', 'master-test-plan'],
        defaultFormatId: 'agile-prd',
        defaultSuiteBlueprintId: 'agile-product-suite',
        starterFormatIds: ['brd', 'agile-prd', 'api-contract']
    },
    Custom: {
        pinnedFormatIds: ['urs', 'frs', 'dsw', 'rtm'],
        defaultFormatId: 'urs',
        defaultSuiteBlueprintId: 'urs-frs-dsw',
        starterFormatIds: ['urs', 'frs', 'dsw']
    }
});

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
                        trialEndsAt: true,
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
        seatLimit: ORG_INCLUDED_PEOPLE,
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
        seatLimit: billing.seatLimit ?? ORG_INCLUDED_PEOPLE,
        trialEndsAt: billing.trialEndsAt instanceof Date
            ? billing.trialEndsAt.toISOString()
            : (billing.trialEndsAt || null),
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

    // Saving needs no one on our side, so every organization saves directly: its preferences are
    // applied now. Only one we manage by hand (MANUAL) still sends a request with a 24-48h clock,
    // because for it our team does the work. Decided here from billing, never from the request.
    const existingBilling = typeof prisma.organizationBilling?.findUnique === 'function'
        ? await prisma.organizationBilling.findUnique({
            where: { organizationId: organization.id },
            select: { status: true, onboardingStatus: true, dedicatedServerRegion: true, opsContactEmail: true }
        })
        : null;
    const savesDirectly = existingBilling?.status !== 'MANUAL';
    // Ops suspended this organization: its settings are not the customer's to change meanwhile.
    if (existingBilling?.onboardingStatus === 'SUSPENDED') {
        throw httpError(403, 'This organization is suspended, so its setup cannot be changed. Contact support.', 'ORG_SUSPENDED');
    }
    const suppliedEmail = payload.opsContactEmail ? String(payload.opsContactEmail).trim().toLowerCase() : '';
    if (!savesDirectly && !suppliedEmail) {
        throw httpError(400, 'Valid technical contact email is required', 'VALIDATION_FAILED');
    }

    if (payload.defaultTemplateId && typeof prisma.documentTemplate?.findUnique === 'function') {
        const tpl = await prisma.documentTemplate.findUnique({
            where: { id: payload.defaultTemplateId },
            select: { id: true, organizationId: true, archivedAt: true }
        });
        if (!tpl || tpl.archivedAt || tpl.organizationId !== organization.id) {
            throw httpError(400, 'Selected default template does not belong to this organization.', 'INVALID_DEFAULT_TEMPLATE');
        }
    }

    const profileDefaults = COMPLIANCE_PROFILE_DEFAULTS[payload.complianceProfile] || COMPLIANCE_PROFILE_DEFAULTS.Custom;
    const resolvedPinnedFormatIds = Array.isArray(payload.pinnedFormatIds) && payload.pinnedFormatIds.length > 0
        ? payload.pinnedFormatIds
        : profileDefaults.pinnedFormatIds;

    const incomingIdPrefixes = payload.idPrefixesByCategory && typeof payload.idPrefixesByCategory === 'object'
        ? Object.fromEntries(
            Object.entries(payload.idPrefixesByCategory)
                .map(([k, v]) => [String(k).trim().toUpperCase(), String(v || '').trim().toUpperCase().slice(0, 24)])
                .filter(([k, v]) => Boolean(k && v))
        )
        : undefined;
    const allPreferredProviders = [
        ...(Array.isArray(payload.preferredProviders) ? payload.preferredProviders : []),
        ...(Array.isArray(payload.otherProviders) ? payload.otherProviders : [])
    ].map((p) => String(p || '').trim()).filter(Boolean);
    const effectiveRuntimeEmbMode = payload.indexingMode === 'custom' ? 'lexical_only' : payload.indexingMode;

    const incomingPolicies = {
        complianceProfile: payload.complianceProfile,
        ...(payload.customComplianceProfile ? { customComplianceProfile: String(payload.customComplianceProfile).trim() } : { customComplianceProfile: null }),
        // Left out when not sent, so a region saved earlier is kept rather than overwritten with nothing.
        ...(payload.region ? { region: payload.region } : {}),
        idPrefix: payload.idPrefix ? String(payload.idPrefix).trim().toUpperCase().slice(0, 24) : undefined,
        ...(incomingIdPrefixes ? { idPrefixesByCategory: incomingIdPrefixes } : {}),
        ...(payload.customPrefixNotes ? { customPrefixNotes: String(payload.customPrefixNotes).trim() } : { customPrefixNotes: null }),
        preferredProviders: allPreferredProviders,
        requireOrgProviderKeys: Boolean(payload.requireOrgProviderKeys),
        pinnedFormatIds: resolvedPinnedFormatIds,
        defaultFormatId: payload.defaultFormatId || resolvedPinnedFormatIds?.[0] || profileDefaults.defaultFormatId || organization.policies?.defaultFormatId || 'ieee830',
        defaultTemplateId: payload.defaultTemplateId ?? null,
        defaultSuiteBlueprintId: payload.defaultSuiteBlueprintId ?? profileDefaults.defaultSuiteBlueprintId ?? null,
        ...(payload.baselineRulesByCategory ? { baselineRulesByCategory: payload.baselineRulesByCategory } : {}),
        security: {
            ...(organization.policies?.security || {}),
            restrictInvitesToDomain: Boolean(payload.restrictInvitesToDomain),
            watermarkExports: Boolean(payload.watermarkExports),
            confidentialityLabel: payload.confidentialityLabel ? String(payload.confidentialityLabel).trim() : null,
            ssoRequested: Boolean(payload.ssoRequested),
            ipAllowlistNotes: payload.ipAllowlistNotes ? String(payload.ipAllowlistNotes).trim() : null,
            customSecurityApprovals: Array.isArray(payload.customSecurityApprovals) ? payload.customSecurityApprovals : [],
            customApprovalNotes: payload.customApprovalNotes ? String(payload.customApprovalNotes).trim() : null
        },
        ...(payload.indexingMode === 'custom' || payload.customIndexingProvider || payload.customIndexingNotes
            ? {
                customIndexing: {
                    provider: payload.customIndexingProvider ? String(payload.customIndexingProvider).trim() : null,
                    notes: payload.customIndexingNotes ? String(payload.customIndexingNotes).trim() : null
                }
            }
            : {}),
        embeddings: {
            mode: effectiveRuntimeEmbMode,
            ...(payload.privateTeiUrl !== undefined ? { privateTeiUrl: payload.privateTeiUrl } : {}),
            ...(payload.privateTeiToken ? { privateTeiToken: payload.privateTeiToken } : {}),
            ...(payload.clearPrivateTeiToken ? { clearPrivateTeiToken: true } : {}),
            allowThirdPartyEmbeddings: effectiveRuntimeEmbMode === 'platform_hybrid' || effectiveRuntimeEmbMode === 'org_byok_openai' || effectiveRuntimeEmbMode === 'org_byok_gemini'
        }
    };

    const { mergedPolicies } = await resolveUpdatedOrgPolicies(organization.policies || {}, incomingPolicies);
    if (payload.needsDedicatedTei && !mergedPolicies?.embeddings?.opsManagedTeiUrl && !mergedPolicies?.embeddings?.privateTeiUrl) {
        mergedPolicies.embeddings.provisioningStatus = 'PENDING_DEDICATED_TEI';
    }

    let customTemplates = typeof prisma.documentTemplate?.findMany === 'function'
        ? await prisma.documentTemplate.findMany({
            where: { organizationId: organization.id, archivedAt: null },
            orderBy: { createdAt: 'desc' },
            select: { id: true, name: true, slug: true, category: true, version: true, specJson: true }
        })
        : [];

    // Seed starter organization templates tailored to the compliance profile if missing
    if (typeof prisma.documentTemplate?.create === 'function') {
        const existingSlugs = new Set(customTemplates.map((t) => String(t.slug || '').toLowerCase()));
        const seeded = [];
        for (const specId of profileDefaults.starterFormatIds || []) {
            const starterSlug = `org-${specId}`;
            if (existingSlugs.has(starterSlug) || existingSlugs.has(specId)) continue;
            const builtin = getFormat(specId);
            if (!builtin || !Array.isArray(builtin.sections)) continue;
            try {
                const row = await prisma.documentTemplate.create({
                    data: {
                        scope: 'ORGANIZATION',
                        organizationId: organization.id,
                        ownerUserId: userId,
                        name: `${organization.name} ${builtin.name}`,
                        slug: starterSlug,
                        description: `${builtin.description} Tailored starter clone for ${payload.complianceProfile}.`,
                        category: builtin.category || 'CUSTOM',
                        version: 1,
                        isPublished: true,
                        isDefault: false,
                        specJson: {
                            ...builtin,
                            id: starterSlug,
                            name: `${organization.name} ${builtin.name}`,
                            ...((incomingIdPrefixes?.[builtin.category] || (payload.idPrefix && builtin.category === 'URS'))
                                ? { idPrefix: (incomingIdPrefixes?.[builtin.category] || String(payload.idPrefix).trim().toUpperCase()).slice(0, 24) }
                                : {})
                        },
                        exportProfileJson: {
                            complianceProfile: payload.complianceProfile,
                            watermarkExports: Boolean(payload.watermarkExports),
                            confidentialityLabel: payload.confidentialityLabel ? String(payload.confidentialityLabel).trim() : null
                        }
                    },
                    select: { id: true, name: true, slug: true, category: true, version: true, specJson: true }
                });
                seeded.push(row);
                existingSlugs.add(starterSlug);
            } catch {
                // Best-effort starter seeding; duplicate/mock create calls do not fail onboarding
            }
        }
        if (seeded.length > 0) {
            customTemplates = [...seeded, ...customTemplates];
        }
    }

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
    const opsContactEmail = suppliedEmail || existingBilling?.opsContactEmail || null;

    const intakeJson = {
        organizationName: payload.organizationName ? String(payload.organizationName).trim() : organization.name,
        domain: payload.domain !== undefined
            ? (payload.domain ? String(payload.domain).trim().toLowerCase() : null)
            : (organization.domain || null),
        complianceProfile: payload.complianceProfile,
        customComplianceProfile: payload.customComplianceProfile ? String(payload.customComplianceProfile).trim() : null,
        region: payload.region || mergedPolicies.region || undefined,
        idPrefix: mergedPolicies.idPrefix || null,
        idPrefixesByCategory: mergedPolicies.idPrefixesByCategory || null,
        customPrefixNotes: payload.customPrefixNotes ? String(payload.customPrefixNotes).trim() : null,
        preferredProviders: allPreferredProviders,
        otherProviders: Array.isArray(payload.otherProviders) ? payload.otherProviders : [],
        otherProvidersNotes: payload.otherProvidersNotes ? String(payload.otherProvidersNotes).trim() : null,
        requireOrgProviderKeys: Boolean(payload.requireOrgProviderKeys),
        requestedIndexingMode: payload.indexingMode,
        needsDedicatedTei: Boolean(payload.needsDedicatedTei),
        hasPrivateTeiUrl: Boolean(mergedPolicies?.embeddings?.privateTeiUrl),
        customIndexingProvider: payload.customIndexingProvider ? String(payload.customIndexingProvider).trim() : null,
        customIndexingNotes: payload.customIndexingNotes ? String(payload.customIndexingNotes).trim() : null,
        networkNotes: payload.networkNotes ? String(payload.networkNotes).trim() : null,
        pinnedFormatIds: resolvedPinnedFormatIds,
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
            ipAllowlistNotes: payload.ipAllowlistNotes ? String(payload.ipAllowlistNotes).trim() : null,
            customSecurityApprovals: Array.isArray(payload.customSecurityApprovals) ? payload.customSecurityApprovals : [],
            customApprovalNotes: payload.customApprovalNotes ? String(payload.customApprovalNotes).trim() : null
        },
        customSetupNotes: payload.customSetupNotes ? String(payload.customSetupNotes).trim() : null,
        referenceFiles: Array.isArray(payload.referenceFiles) ? payload.referenceFiles : [],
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
                seatLimit: ORG_INCLUDED_PEOPLE,
                opsContactEmail,
                intakeJson,
                ...(savesDirectly
                    ? { onboardingStatus: 'ACTIVE' }
                    : { onboardingStatus: 'IN_PROGRESS', intakeSubmittedAt: submittedAt, estimatedReadyAt })
            },
            update: savesDirectly
                ? {
                    ...(suppliedEmail ? { opsContactEmail: suppliedEmail } : {}),
                    intakeJson,
                    // Saved settings are live. IN_PROGRESS (a request we are still working) and
                    // SUSPENDED are ours to change, not the customer's save button.
                    ...(existingBilling?.onboardingStatus === 'NEEDS_SETUP' ? { onboardingStatus: 'ACTIVE' } : {})
                }
                : {
                    onboardingStatus: 'IN_PROGRESS',
                    opsContactEmail,
                    intakeJson,
                    intakeSubmittedAt: submittedAt,
                    estimatedReadyAt
                }
        })
    ]);

    await auditOrgAction(userId, organization.id, savesDirectly ? 'ORG_SETTINGS_SAVED' : 'ORG_ONBOARDING_SUBMITTED', {
        region: payload.region,
        complianceProfile: payload.complianceProfile,
        indexingMode: payload.indexingMode,
        needsDedicatedTei: Boolean(payload.needsDedicatedTei),
        preferredProviders: allPreferredProviders,
        customTemplatesCount: customTemplates.length,
        referenceFilesCount: Array.isArray(payload.referenceFiles) ? payload.referenceFiles.length : 0,
        createdTeamsCount: createdTeams.length
    });

    // Saving needs no one on our side. A note, a file, a network detail or a custom index is a
    // request for something by hand, so that alone reaches ops (with no 24-48h clock).
    const asksUsForSomething = Boolean(
        payload.customSetupNotes || payload.networkNotes || payload.customIndexingProvider
        || payload.customIndexingNotes || payload.indexingMode === 'custom'
        || payload.ssoRequested || payload.ipAllowlistNotes
        || payload.otherProvidersNotes || payload.customPrefixNotes || payload.customApprovalNotes
        || (Array.isArray(payload.customSecurityApprovals) && payload.customSecurityApprovals.length > 0)
        || (Array.isArray(payload.referenceFiles) && payload.referenceFiles.length > 0)
        // A dedicated server we have not sold them: the old free request, still ours to answer.
        || (Boolean(payload.needsDedicatedTei) && !existingBilling?.dedicatedServerRegion)
    );
    if (!savesDirectly || asksUsForSomething) void notifyPlatformOps({
        eventType: savesDirectly ? 'ORG_SETTINGS_SAVED_WITH_NOTES' : 'ORG_ONBOARDING_SUBMITTED',
        summary: savesDirectly
            ? `${organization.slug} saved its settings and asked us for something (notes, files or a custom setup). No deadline.`
            : `Onboarding setup submitted for ${organization.slug} (24-48h provisioning SLA)`,
        fields: {
            orgSlug: organization.slug,
            orgName: intakeJson.organizationName,
            domain: intakeJson.domain || 'none',
            // Only a request we must answer carries who to write to. A save that merely mentions
            // something by hand names the organization; its contact is on the admin page.
            ...(savesDirectly ? {} : { setupContact: opsContactEmail || 'none given' }),
            planTier: billing.planTier,
            billingStatus: billing.status,
            region: payload.region,
            complianceProfile: payload.customComplianceProfile ? `${payload.complianceProfile}: ${payload.customComplianceProfile}` : payload.complianceProfile,
            preferredProviders: allPreferredProviders.join(', '),
            requireOrgProviderKeys: Boolean(payload.requireOrgProviderKeys),
            indexingMode: payload.customIndexingProvider ? `${payload.indexingMode} (${payload.customIndexingProvider})` : payload.indexingMode,
            needsDedicatedTei: Boolean(payload.needsDedicatedTei),
            pinnedStandards: resolvedPinnedFormatIds.join(', '),
            customTemplates: customTemplates.map((t) => `${t.name} (${t.category})`).join(', ') || 'none',
            referenceFiles: (payload.referenceFiles || []).map((f) => f.filename).join(', ') || 'none',
            ssoRequested: Boolean(payload.ssoRequested),
            domainRestrictedInvites: Boolean(payload.restrictInvitesToDomain),
            starterTeams: requestedTeams.join(', ') || 'none',
            estimatedReadyAt: estimatedReadyAt.toISOString()
        }
    });

    return {
        saved: savesDirectly,
        onboardingStatus: billing.onboardingStatus,
        intakeSubmittedAt: savesDirectly ? null : submittedAt.toISOString(),
        estimatedReadyAt: savesDirectly
            ? (billing.estimatedReadyAt instanceof Date ? billing.estimatedReadyAt.toISOString() : (billing.estimatedReadyAt || null))
            : estimatedReadyAt.toISOString(),
        intake: intakeJson,
        createdTeams
    };
}

/**
 * Ingest and store a reference document (SOP, architecture PDF, sample spec, security questionnaire, etc.)
 * uploaded by an organization admin during setup for 24-48h custom provisioning.
 */
export async function uploadOrgOnboardingFile(userId, orgIdOrSlug, {
    filename,
    mimeType = null,
    base64Data = null,
    textData = null,
    notes = null
} = {}) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canManagePolicies');
    const artifact = await ingestBriefArtifact({
        userId,
        projectId: null,
        filename,
        mimeType,
        base64Data,
        textData
    });

    await auditOrgAction(userId, organization.id, 'ORG_ONBOARDING_FILE_UPLOADED', {
        artifactId: artifact.artifactId,
        filename: artifact.filename,
        byteSize: artifact.byteSize
    });

    return {
        file: {
            id: artifact.artifactId,
            artifactId: artifact.artifactId,
            filename: artifact.filename,
            mimeType: artifact.mimeType,
            byteSize: artifact.byteSize,
            sha256: artifact.sha256,
            excerpt: artifact.extractedText ? artifact.extractedText.slice(0, 4000) : '',
            notes: notes ? String(notes).trim() : null,
            warnings: artifact.warnings || [],
            uploadedAt: new Date().toISOString()
        }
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
                // A validated public host must not be able to bounce the probe to an internal address.
                redirect: 'error',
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
