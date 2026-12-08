-- Organizations Mode, Custom FormatSpecV2 Document Templates, Multi-Document Suites, and Cross-Doc Traceability

-- Locking: Prisma sends this file as a single query, which Postgres runs as one transaction
-- unless told otherwise. The COMMITs release each lock on a populated table (teams, Project,
-- AuditLog, Analysis) as soon as its step is done, and let VALIDATE CONSTRAINT run without
-- blocking writes. Every statement is idempotent, so after a failure (including a lock timeout):
--   prisma migrate resolve --rolled-back 20261208140000_organizations_templates_suites_and_convergence
--   prisma migrate deploy
SET lock_timeout = '5s';

-- 1. Enums (idempotent)
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OrgRole') THEN
        CREATE TYPE "OrgRole" AS ENUM ('OWNER', 'ADMIN', 'STANDARDS_ARCHITECT', 'APPROVER', 'MEMBER', 'AUDITOR');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TemplateScope') THEN
        CREATE TYPE "TemplateScope" AS ENUM ('SYSTEM', 'ORGANIZATION', 'TEAM', 'PERSONAL');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DocumentCategory') THEN
        CREATE TYPE "DocumentCategory" AS ENUM ('SRS', 'URS', 'FRS', 'DS', 'IQ', 'OQ', 'PQ', 'PRD', 'RTM', 'CUSTOM');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'SuiteTraceRelation') THEN
        CREATE TYPE "SuiteTraceRelation" AS ENUM ('DERIVES', 'DESIGNED_BY', 'VERIFIED_BY_IQ', 'VERIFIED_BY_OQ', 'VERIFIED_BY_PQ', 'CONSOLIDATES', 'RELATED');
    END IF;
END $$;

-- 2. Organizations
CREATE TABLE IF NOT EXISTS "organizations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "domain" TEXT,
    "ownerId" TEXT NOT NULL,
    "authVersion" INTEGER NOT NULL DEFAULT 1,
    "policies" JSONB,
    "brandingJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "organizations_slug_key" ON "organizations"("slug");
CREATE INDEX IF NOT EXISTS "organizations_ownerId_idx" ON "organizations"("ownerId");

CREATE TABLE IF NOT EXISTS "organization_members" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "OrgRole" NOT NULL DEFAULT 'MEMBER',
    "invitedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "organization_members_organizationId_userId_key" ON "organization_members"("organizationId", "userId");
CREATE INDEX IF NOT EXISTS "organization_members_userId_idx" ON "organization_members"("userId");

CREATE TABLE IF NOT EXISTS "organization_invites" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "email" TEXT,
    "tokenHash" TEXT NOT NULL,
    "role" "OrgRole" NOT NULL DEFAULT 'MEMBER',
    "invitedById" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "organization_invites_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "organization_invites_tokenHash_key" ON "organization_invites"("tokenHash");
CREATE INDEX IF NOT EXISTS "organization_invites_organizationId_revokedAt_acceptedAt_idx" ON "organization_invites"("organizationId", "revokedAt", "acceptedAt");
CREATE INDEX IF NOT EXISTS "organization_invites_invitedById_idx" ON "organization_invites"("invitedById");

CREATE TABLE IF NOT EXISTS "org_provider_keys" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "provider" "AiProvider" NOT NULL,
    "encryptedKey" TEXT NOT NULL,
    "maskedKey" TEXT NOT NULL,
    "label" TEXT,
    "availableModels" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "org_provider_keys_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "org_provider_keys_organizationId_provider_key" ON "org_provider_keys"("organizationId", "provider");
CREATE INDEX IF NOT EXISTS "org_provider_keys_organizationId_idx" ON "org_provider_keys"("organizationId");

-- 3. Document Templates & Suite Blueprints
CREATE TABLE IF NOT EXISTS "document_templates" (
    "id" TEXT NOT NULL,
    "scope" "TemplateScope" NOT NULL DEFAULT 'ORGANIZATION',
    "organizationId" TEXT,
    "teamId" TEXT,
    "ownerUserId" TEXT,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" "DocumentCategory" NOT NULL DEFAULT 'CUSTOM',
    "version" INTEGER NOT NULL DEFAULT 1,
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "specJson" JSONB NOT NULL,
    "exportProfileJson" JSONB,
    "sourceArtifactId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "document_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "document_templates_organizationId_category_isPublished_idx" ON "document_templates"("organizationId", "category", "isPublished");
CREATE INDEX IF NOT EXISTS "document_templates_teamId_isPublished_idx" ON "document_templates"("teamId", "isPublished");
CREATE INDEX IF NOT EXISTS "document_templates_ownerUserId_isPublished_idx" ON "document_templates"("ownerUserId", "isPublished");
CREATE INDEX IF NOT EXISTS "document_templates_slug_version_idx" ON "document_templates"("slug", "version");

CREATE TABLE IF NOT EXISTS "document_suite_blueprints" (
    "id" TEXT NOT NULL,
    "scope" "TemplateScope" NOT NULL DEFAULT 'ORGANIZATION',
    "organizationId" TEXT,
    "teamId" TEXT,
    "ownerUserId" TEXT,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "nodesJson" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "document_suite_blueprints_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "document_suite_blueprints_organizationId_idx" ON "document_suite_blueprints"("organizationId");
CREATE INDEX IF NOT EXISTS "document_suite_blueprints_teamId_idx" ON "document_suite_blueprints"("teamId");
CREATE INDEX IF NOT EXISTS "document_suite_blueprints_ownerUserId_idx" ON "document_suite_blueprints"("ownerUserId");
CREATE INDEX IF NOT EXISTS "document_suite_blueprints_slug_idx" ON "document_suite_blueprints"("slug");

CREATE TABLE IF NOT EXISTS "analysis_suites" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "projectId" TEXT,
    "organizationId" TEXT,
    "teamId" TEXT,
    "createdById" TEXT NOT NULL,
    "blueprintId" TEXT,
    "blueprintSnapshot" JSONB,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "analysis_suites_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "analysis_suites_organizationId_updatedAt_idx" ON "analysis_suites"("organizationId", "updatedAt" DESC);
CREATE INDEX IF NOT EXISTS "analysis_suites_teamId_updatedAt_idx" ON "analysis_suites"("teamId", "updatedAt" DESC);
CREATE INDEX IF NOT EXISTS "analysis_suites_projectId_idx" ON "analysis_suites"("projectId");
CREATE INDEX IF NOT EXISTS "analysis_suites_createdById_idx" ON "analysis_suites"("createdById");

CREATE TABLE IF NOT EXISTS "cross_doc_requirement_traces" (
    "id" TEXT NOT NULL,
    "suiteId" TEXT NOT NULL,
    "upstreamAnalysisId" TEXT NOT NULL,
    "upstreamReqId" TEXT NOT NULL,
    "downstreamAnalysisId" TEXT NOT NULL,
    "downstreamReqId" TEXT NOT NULL,
    "relationType" "SuiteTraceRelation" NOT NULL DEFAULT 'DERIVES',
    "isSuspect" BOOLEAN NOT NULL DEFAULT false,
    "suspectReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cross_doc_requirement_traces_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "cross_doc_requirement_traces_unique_edge_key" ON "cross_doc_requirement_traces"("suiteId", "upstreamAnalysisId", "upstreamReqId", "downstreamAnalysisId", "downstreamReqId", "relationType");
CREATE INDEX IF NOT EXISTS "cross_doc_requirement_traces_suiteId_isSuspect_idx" ON "cross_doc_requirement_traces"("suiteId", "isSuspect");
CREATE INDEX IF NOT EXISTS "cross_doc_requirement_traces_upstreamAnalysisId_upstreamReqId_idx" ON "cross_doc_requirement_traces"("upstreamAnalysisId", "upstreamReqId");
CREATE INDEX IF NOT EXISTS "cross_doc_requirement_traces_downstreamAnalysisId_downstreamReqId_idx" ON "cross_doc_requirement_traces"("downstreamAnalysisId", "downstreamReqId");

COMMIT;

-- 4. Existing table columns & indexes
ALTER TABLE "teams" ADD COLUMN IF NOT EXISTS "organizationId" TEXT;
CREATE INDEX IF NOT EXISTS "teams_organizationId_idx" ON "teams"("organizationId");
COMMIT;

ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "organizationId" TEXT;
CREATE INDEX IF NOT EXISTS "Project_organizationId_idx" ON "Project"("organizationId");
CREATE INDEX IF NOT EXISTS "Project_organizationId_updatedAt_idx" ON "Project"("organizationId", "updatedAt" DESC);
COMMIT;

ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "organizationId" TEXT;
CREATE INDEX IF NOT EXISTS "AuditLog_organizationId_createdAt_idx" ON "AuditLog"("organizationId", "createdAt");
COMMIT;

ALTER TABLE "Analysis"
    ADD COLUMN IF NOT EXISTS "templateId" TEXT,
    ADD COLUMN IF NOT EXISTS "templateVersion" INTEGER,
    ADD COLUMN IF NOT EXISTS "documentCategory" "DocumentCategory",
    ADD COLUMN IF NOT EXISTS "suiteId" TEXT,
    ADD COLUMN IF NOT EXISTS "suiteSlotKey" TEXT;
CREATE INDEX IF NOT EXISTS "Analysis_templateId_idx" ON "Analysis"("templateId");
CREATE INDEX IF NOT EXISTS "Analysis_suiteId_idx" ON "Analysis"("suiteId");
COMMIT;

-- 5. Foreign keys (safe if absent)
DO $$ BEGIN
    ALTER TABLE "organizations" ADD CONSTRAINT "organizations_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "organization_invites" ADD CONSTRAINT "organization_invites_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "organization_invites" ADD CONSTRAINT "organization_invites_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "organization_invites" ADD CONSTRAINT "organization_invites_acceptedById_fkey" FOREIGN KEY ("acceptedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "org_provider_keys" ADD CONSTRAINT "org_provider_keys_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "teams" ADD CONSTRAINT "teams_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "Project" ADD CONSTRAINT "Project_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "document_templates" ADD CONSTRAINT "document_templates_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "document_templates" ADD CONSTRAINT "document_templates_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "document_templates" ADD CONSTRAINT "document_templates_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "document_suite_blueprints" ADD CONSTRAINT "document_suite_blueprints_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "document_suite_blueprints" ADD CONSTRAINT "document_suite_blueprints_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "document_suite_blueprints" ADD CONSTRAINT "document_suite_blueprints_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "analysis_suites" ADD CONSTRAINT "analysis_suites_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "analysis_suites" ADD CONSTRAINT "analysis_suites_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "analysis_suites" ADD CONSTRAINT "analysis_suites_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "analysis_suites" ADD CONSTRAINT "analysis_suites_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "analysis_suites" ADD CONSTRAINT "analysis_suites_blueprintId_fkey" FOREIGN KEY ("blueprintId") REFERENCES "document_suite_blueprints"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "document_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "analysis_suites"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "cross_doc_requirement_traces" ADD CONSTRAINT "cross_doc_requirement_traces_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "analysis_suites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "cross_doc_requirement_traces" ADD CONSTRAINT "cross_doc_requirement_traces_upstreamAnalysisId_fkey" FOREIGN KEY ("upstreamAnalysisId") REFERENCES "Analysis"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE "cross_doc_requirement_traces" ADD CONSTRAINT "cross_doc_requirement_traces_downstreamAnalysisId_fkey" FOREIGN KEY ("downstreamAnalysisId") REFERENCES "Analysis"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 6. Validate the keys on populated tables, one transaction each
COMMIT;
ALTER TABLE "teams" VALIDATE CONSTRAINT "teams_organizationId_fkey";
COMMIT;
ALTER TABLE "Project" VALIDATE CONSTRAINT "Project_organizationId_fkey";
COMMIT;
ALTER TABLE "AuditLog" VALIDATE CONSTRAINT "AuditLog_organizationId_fkey";
COMMIT;
ALTER TABLE "Analysis" VALIDATE CONSTRAINT "Analysis_templateId_fkey";
COMMIT;
ALTER TABLE "Analysis" VALIDATE CONSTRAINT "Analysis_suiteId_fkey";
COMMIT;

RESET lock_timeout;
