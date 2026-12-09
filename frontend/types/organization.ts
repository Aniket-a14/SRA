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
    | 'platform_hybrid';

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
    hasPrivateTeiToken?: boolean;
    maskedTeiToken?: string | null;
    provisionedAt?: string | null;
}

export interface OrganizationPolicies {
    defaultFormatId?: string;
    defaultTemplateId?: string | null;
    requireOrgProviderKeys?: boolean;
    baselineRulesByCategory?: Record<string, { requiredApproverRole?: OrgRole }>;
    embeddings?: OrganizationEmbeddingPolicy;
    [key: string]: unknown;
}

export interface OrganizationBillingSummary {
    planTier: 'TRIAL' | 'TEAM' | 'ORGANIZATION' | 'ENTERPRISE';
    status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'MANUAL';
    billingCycle?: string | null;
    seatLimit: number;
    currentPeriodEnd?: string | null;
    onboardingStatus: 'NEEDS_SETUP' | 'ACTIVE' | 'SUSPENDED';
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
