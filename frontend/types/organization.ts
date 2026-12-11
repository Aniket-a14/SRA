export type OrgRole =
    | 'OWNER'
    | 'ADMIN'
    | 'STANDARDS_ARCHITECT'
    | 'APPROVER'
    | 'MEMBER'
    | 'AUDITOR';

export type DocumentCategory =
    | 'SRS'
    | 'URS'
    | 'FRS'
    | 'DS'
    | 'IQ'
    | 'OQ'
    | 'PQ'
    | 'RTM'
    | 'PRD'
    | 'CUSTOM';

export type TemplateScope = 'SYSTEM' | 'PERSONAL' | 'TEAM' | 'ORGANIZATION';

export interface OrgCapabilities {
    canView: boolean;
    canViewAuditLogs: boolean;
    canCreateDocuments: boolean;
    canApproveBaselines: boolean;
    canManageTemplates: boolean;
    canManageTeams: boolean;
    canManageMembers: boolean;
    canManagePolicies: boolean;
    canManageKeys: boolean;
    canManageAdmins: boolean;
    canDeleteOrg: boolean;
}

export interface OrganizationMember {
    id: string;
    organizationId: string;
    userId: string;
    role: OrgRole;
    createdAt: string;
    user: {
        id: string;
        name: string | null;
        email: string;
        image?: string | null;
    };
}

export interface OrganizationInvite {
    id: string;
    email: string | null;
    role: OrgRole;
    expiresAt: string;
    createdAt: string;
    invitedBy?: { id: string; name: string | null; email: string } | null;
}

export interface AttachedTeamSummary {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    organizationId: string | null;
    owner?: { id: string; name: string | null; email: string } | null;
    _count?: { members: number; projects: number };
}

export type OrgEmbeddingMode =
    | 'lexical_only'
    | 'zero_third_party_tei'
    | 'org_byok_openai'
    | 'org_byok_gemini'
    | 'platform_hybrid'
    | 'custom';

export type OrgEmbeddingProvisioningStatus =
    | 'PENDING_DEDICATED_TEI'
    | 'ACTIVE'
    | 'SUSPENDED';

export interface OrganizationEmbeddingPolicy {
    mode?: OrgEmbeddingMode;
    provisioningStatus?: OrgEmbeddingProvisioningStatus;
    privateTeiUrl?: string | null;
    opsManagedTeiUrl?: string | null;
    allowThirdPartyEmbeddings?: boolean;
    openaiModel?: string | null;
    geminiModel?: string | null;
    hasPrivateTeiToken?: boolean;
    maskedTeiToken?: string | null;
    provisionedAt?: string | null;
    /** Set by our team when the dedicated server is already set up, even before its address is saved. */
    serverReadyAt?: string | null;
}

export type OrgOnboardingStatus = 'NEEDS_SETUP' | 'IN_PROGRESS' | 'ACTIVE' | 'SUSPENDED';

export interface OrganizationSecurityPolicy {
    restrictInvitesToDomain?: boolean;
    watermarkExports?: boolean;
    confidentialityLabel?: string | null;
    ssoRequested?: boolean;
    ipAllowlistNotes?: string | null;
    customSecurityApprovals?: string[];
    customApprovalNotes?: string | null;
}

export interface OrganizationPolicies {
    defaultFormatId?: string;
    defaultTemplateId?: string | null;
    defaultSuiteBlueprintId?: string | null;
    complianceProfile?: string | null;
    customComplianceProfile?: string | null;
    region?: 'US' | 'EU' | 'INDIA' | 'APAC' | null;
    idPrefix?: string | null;
    idPrefixesByCategory?: Record<string, string>;
    customPrefixNotes?: string | null;
    preferredProviders?: string[];
    pinnedFormatIds?: string[];
    requireOrgProviderKeys?: boolean;
    /** false: this organization's drafts never draw on the shared knowledge pool. Unset means allowed. */
    allowSharedKnowledge?: boolean;
    baselineRulesByCategory?: Record<string, { requiredApproverRole?: OrgRole }>;
    security?: OrganizationSecurityPolicy;
    embeddings?: OrganizationEmbeddingPolicy;
    customIndexing?: {
        provider?: string | null;
        notes?: string | null;
    };
    [key: string]: unknown;
}

export interface OrgOnboardingReferenceFile {
    id?: string;
    artifactId?: string;
    filename: string;
    mimeType?: string | null;
    byteSize?: number;
    sha256?: string;
    excerpt?: string | null;
    notes?: string | null;
    uploadedAt?: string;
}

export interface OrgOnboardingIntakeSummary {
    organizationName?: string;
    domain?: string | null;
    complianceProfile?: string;
    customComplianceProfile?: string | null;
    region?: string;
    idPrefix?: string | null;
    idPrefixesByCategory?: Record<string, string> | null;
    customPrefixNotes?: string | null;
    preferredProviders?: string[];
    otherProviders?: string[];
    otherProvidersNotes?: string | null;
    requireOrgProviderKeys?: boolean;
    requestedIndexingMode?: string;
    needsDedicatedTei?: boolean;
    hasPrivateTeiUrl?: boolean;
    customIndexingProvider?: string | null;
    customIndexingNotes?: string | null;
    networkNotes?: string | null;
    pinnedFormatIds?: string[];
    defaultFormatId?: string;
    defaultTemplateId?: string | null;
    defaultSuiteBlueprintId?: string | null;
    customTemplates?: Array<{
        id: string;
        name: string;
        slug: string;
        category: string;
        version: number;
        sectionCount?: number;
        formatSpecJson?: Record<string, unknown> | null;
    }>;
    security?: OrganizationSecurityPolicy;
    customSetupNotes?: string | null;
    referenceFiles?: OrgOnboardingReferenceFile[];
    starterTeams?: string[];
    submittedByRole?: string;
}

export interface OrganizationBillingSummary {
    planTier: 'TRIAL' | 'TEAM' | 'ORGANIZATION' | 'ENTERPRISE';
    status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'MANUAL';
    billingCycle?: string | null;
    seatLimit: number;
    dedicatedServerRegion?: 'US' | 'INDIA' | 'EU' | 'APAC' | null;
    hasBillingPortal?: boolean;
    /** Paid through checkout (active or past due with a subscription). The same for every role. */
    paidViaCheckout?: boolean;
    /** The most one online checkout may cost, in cents. Missing or null means there is no cap. */
    orderLimitCents?: number | null;
    currentPeriodEnd?: string | null;
    trialEndsAt?: string | null;
    onboardingStatus: OrgOnboardingStatus;
    opsContactEmail?: string | null;
    intakeSubmittedAt?: string | null;
    estimatedReadyAt?: string | null;
    activatedAt?: string | null;
    intakeJson?: OrgOnboardingIntakeSummary | null;
}

export interface OrgOnboardingState {
    organizationId: string;
    slug: string;
    onboardingStatus: OrgOnboardingStatus;
    planTier: OrganizationBillingSummary['planTier'];
    billingStatus: OrganizationBillingSummary['status'];
    seatLimit: number;
    intakeSubmittedAt: string | null;
    estimatedReadyAt: string | null;
    activatedAt: string | null;
    opsContactEmail?: string | null;
    intake?: OrgOnboardingIntakeSummary | null;
    customTemplates?: Array<{ id: string; name: string; category: string; version: number; slug: string }>;
    readiness: {
        hasSharedKey: boolean;
        sharedKeysCount: number;
        embeddingsMode: string;
        teiProvisioned: boolean;
        templatesCount: number;
        teamsCount: number;
        domainLocked: boolean;
    };
}

export interface OrganizationRecord {
    id: string;
    name: string;
    slug: string;
    domain: string | null;
    ownerId: string;
    branding?: Record<string, unknown> | null;
    policies?: OrganizationPolicies | null;
    billing?: OrganizationBillingSummary | null;
    createdAt: string;
    updatedAt: string;
    myRole: OrgRole;
    capabilities: OrgCapabilities;
    owner?: { id: string; name: string | null; email: string; image?: string | null };
    members?: OrganizationMember[];
    teams?: AttachedTeamSummary[];
    invites?: OrganizationInvite[];
    _count?: {
        members: number;
        teams: number;
        projects: number;
        templates: number;
        suites: number;
        analyses: number;
    };
}

export interface DocumentTemplateRecord {
    id: string;
    slug: string;
    name: string;
    description: string | null;
    category: DocumentCategory;
    scope: TemplateScope;
    organizationId: string | null;
    teamId: string | null;
    userId: string | null;
    version: number;
    parentTemplateId: string | null;
    isDefault: boolean;
    isArchived: boolean;
    isSystem: boolean;
    formatSpecJson: Record<string, unknown>;
    exportProfileJson?: Record<string, unknown> | null;
    createdAt?: string;
    updatedAt?: string;
}

export interface OrgProjectSummary {
    id: string;
    name: string;
    description: string | null;
    teamId: string | null;
    organizationId: string | null;
    team?: { id: string; name: string; slug: string } | null;
    _count?: { analyses: number; members: number };
}

export interface OrgDocumentSummary {
    id: string;
    title: string;
    version: number;
    status: string;
    resultQuality: string;
    isFinalized: boolean;
    documentCategory: DocumentCategory | null;
    templateId: string | null;
    templateVersion: number;
    suiteId: string | null;
    suiteSlotKey: string | null;
    projectId: string | null;
    organizationId: string | null;
    createdAt: string;
    updatedAt: string;
    project?: { id: string; name: string; teamId: string | null } | null;
    baseline?: { state: string; approvedAt: string | null } | null;
}

export interface OrgAuditLogEntry {
    id: string;
    action: string;
    resource: string;
    resourceId: string | null;
    status: string;
    metadata?: Record<string, unknown> | null;
    createdAt: string;
    user?: { id: string; name: string | null; email: string } | null;
}

export interface OrgProviderKeySummary {
    id: string;
    organizationId: string;
    provider: string;
    maskedKey: string;
    label: string | null;
    availableModels: Array<{ id: string; label?: string }> | null;
    isActive: boolean;
    updatedAt: string;
}
