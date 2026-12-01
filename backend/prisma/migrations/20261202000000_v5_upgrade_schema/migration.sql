-- v5.0 Upgrade Schema: Baseline Sign-off, Relational Traceability, Self-Hosted Postgres Worker Queue,
-- Token Usage Observatory, Multimodal Ingestion Artifacts, and External Tracker Links.

DO $$ BEGIN
  CREATE TYPE "BaselineState" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'SUPERSEDED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "TraceLinkStatus" AS ENUM ('PROPOSED', 'PARTIAL', 'VERIFIED', 'FAILED', 'PENDING');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "TokenUsageSource" AS ENUM ('PROVIDER', 'ESTIMATED', 'UNAVAILABLE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "WorkerJobStatus" AS ENUM ('PENDING', 'CLAIMED', 'COMPLETED', 'FAILED', 'DEAD');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ArtifactExtractionStatus" AS ENUM ('PENDING', 'EXTRACTED', 'PARTIAL', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "analysis_baselines" (
  "id" TEXT NOT NULL,
  "analysisId" TEXT NOT NULL,
  "projectId" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "state" "BaselineState" NOT NULL DEFAULT 'DRAFT',
  "submittedById" TEXT,
  "reviewedById" TEXT,
  "approvedAt" TIMESTAMP(3),
  "notes" TEXT,
  "contentHash" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analysis_baselines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "analysis_baselines_analysisId_key" UNIQUE ("analysisId"),
  CONSTRAINT "analysis_baselines_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "analysis_baselines_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "analysis_baselines_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "analysis_baselines_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "analysis_baselines_projectId_state_idx" ON "analysis_baselines"("projectId", "state");
CREATE INDEX IF NOT EXISTS "analysis_baselines_state_updatedAt_idx" ON "analysis_baselines"("state", "updatedAt");

CREATE TABLE IF NOT EXISTS "baseline_audit_events" (
  "id" TEXT NOT NULL,
  "baselineId" TEXT NOT NULL,
  "actorId" TEXT,
  "action" TEXT NOT NULL,
  "fromState" "BaselineState",
  "toState" "BaselineState" NOT NULL,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "baseline_audit_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "baseline_audit_events_baselineId_fkey" FOREIGN KEY ("baselineId") REFERENCES "analysis_baselines"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "baseline_audit_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "baseline_audit_events_baselineId_createdAt_idx" ON "baseline_audit_events"("baselineId", "createdAt");

CREATE TABLE IF NOT EXISTS "requirement_links" (
  "id" TEXT NOT NULL,
  "analysisId" TEXT NOT NULL,
  "projectId" TEXT,
  "reqId" TEXT NOT NULL,
  "filePath" TEXT NOT NULL,
  "symbolName" TEXT,
  "status" "TraceLinkStatus" NOT NULL DEFAULT 'PENDING',
  "evidenceType" TEXT NOT NULL DEFAULT 'file',
  "lastCheckedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "requirement_links_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "requirement_links_analysisId_reqId_filePath_key" UNIQUE ("analysisId", "reqId", "filePath"),
  CONSTRAINT "requirement_links_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "requirement_links_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "requirement_links_projectId_reqId_idx" ON "requirement_links"("projectId", "reqId");
CREATE INDEX IF NOT EXISTS "requirement_links_analysisId_status_idx" ON "requirement_links"("analysisId", "status");

CREATE TABLE IF NOT EXISTS "worker_jobs" (
  "id" TEXT NOT NULL,
  "jobType" TEXT NOT NULL DEFAULT 'analysis.run',
  "analysisId" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "priority" INTEGER NOT NULL DEFAULT 100,
  "status" "WorkerJobStatus" NOT NULL DEFAULT 'PENDING',
  "payload" JSONB NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 3,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedBy" TEXT,
  "lockedUntil" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "deadLetterReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "worker_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "worker_jobs_idempotencyKey_key" UNIQUE ("idempotencyKey")
);

CREATE INDEX IF NOT EXISTS "worker_jobs_status_availableAt_priority_createdAt_idx" ON "worker_jobs"("status", "availableAt", "priority", "createdAt");
CREATE INDEX IF NOT EXISTS "worker_jobs_analysisId_idx" ON "worker_jobs"("analysisId");

CREATE TABLE IF NOT EXISTS "token_usage_events" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "projectId" TEXT,
  "analysisId" TEXT,
  "stage" TEXT,
  "provider" TEXT NOT NULL,
  "modelName" TEXT NOT NULL,
  "inputTokens" INTEGER NOT NULL DEFAULT 0,
  "outputTokens" INTEGER NOT NULL DEFAULT 0,
  "cachedTokens" INTEGER NOT NULL DEFAULT 0,
  "estimatedCostUsd" DOUBLE PRECISION,
  "rateVersion" TEXT NOT NULL DEFAULT '2026-12',
  "usageSource" "TokenUsageSource" NOT NULL DEFAULT 'PROVIDER',
  "latencyMs" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'SUCCESS',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "token_usage_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "token_usage_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "token_usage_events_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "token_usage_events_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "token_usage_events_userId_createdAt_idx" ON "token_usage_events"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "token_usage_events_projectId_createdAt_idx" ON "token_usage_events"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "token_usage_events_analysisId_createdAt_idx" ON "token_usage_events"("analysisId", "createdAt");
CREATE INDEX IF NOT EXISTS "token_usage_events_provider_modelName_idx" ON "token_usage_events"("provider", "modelName");

CREATE TABLE IF NOT EXISTS "analysis_source_artifacts" (
  "id" TEXT NOT NULL,
  "analysisId" TEXT,
  "userId" TEXT NOT NULL,
  "projectId" TEXT,
  "filename" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "extractionStatus" "ArtifactExtractionStatus" NOT NULL DEFAULT 'PENDING',
  "extractedText" TEXT,
  "segments" JSONB,
  "warnings" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analysis_source_artifacts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "analysis_source_artifacts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "analysis_source_artifacts_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "analysis_source_artifacts_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "analysis_source_artifacts_userId_createdAt_idx" ON "analysis_source_artifacts"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "analysis_source_artifacts_analysisId_idx" ON "analysis_source_artifacts"("analysisId");
CREATE INDEX IF NOT EXISTS "analysis_source_artifacts_sha256_idx" ON "analysis_source_artifacts"("sha256");

CREATE TABLE IF NOT EXISTS "external_work_item_links" (
  "id" TEXT NOT NULL,
  "analysisId" TEXT NOT NULL,
  "projectId" TEXT,
  "reqId" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'GITHUB',
  "externalId" TEXT NOT NULL,
  "externalUrl" TEXT,
  "lastSyncedHash" TEXT,
  "lastWebhookDeliveryId" TEXT,
  "state" TEXT NOT NULL DEFAULT 'OPEN',
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "external_work_item_links_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "external_work_item_links_analysisId_reqId_provider_key" UNIQUE ("analysisId", "reqId", "provider"),
  CONSTRAINT "external_work_item_links_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "external_work_item_links_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "external_work_item_links_provider_externalId_idx" ON "external_work_item_links"("provider", "externalId");
CREATE INDEX IF NOT EXISTS "external_work_item_links_projectId_state_idx" ON "external_work_item_links"("projectId", "state");

-- Match Supabase RLS posture across all new v5 public tables
ALTER TABLE "analysis_baselines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "baseline_audit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "requirement_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "worker_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "token_usage_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "analysis_source_artifacts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "external_work_item_links" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON
            "analysis_baselines",
            "baseline_audit_events",
            "requirement_links",
            "worker_jobs",
            "token_usage_events",
            "analysis_source_artifacts",
            "external_work_item_links"
        FROM anon;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON
            "analysis_baselines",
            "baseline_audit_events",
            "requirement_links",
            "worker_jobs",
            "token_usage_events",
            "analysis_source_artifacts",
            "external_work_item_links"
        FROM authenticated;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            "analysis_baselines",
            "baseline_audit_events",
            "requirement_links",
            "worker_jobs",
            "token_usage_events",
            "analysis_source_artifacts",
            "external_work_item_links"
        TO sra_api_role;

        DROP POLICY IF EXISTS "sra_api_role_analysis_baselines" ON "analysis_baselines";
        CREATE POLICY "sra_api_role_analysis_baselines" ON "analysis_baselines" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_baseline_audit_events" ON "baseline_audit_events";
        CREATE POLICY "sra_api_role_baseline_audit_events" ON "baseline_audit_events" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_requirement_links" ON "requirement_links";
        CREATE POLICY "sra_api_role_requirement_links" ON "requirement_links" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_worker_jobs" ON "worker_jobs";
        CREATE POLICY "sra_api_role_worker_jobs" ON "worker_jobs" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_token_usage_events" ON "token_usage_events";
        CREATE POLICY "sra_api_role_token_usage_events" ON "token_usage_events" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_analysis_source_artifacts" ON "analysis_source_artifacts";
        CREATE POLICY "sra_api_role_analysis_source_artifacts" ON "analysis_source_artifacts" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_external_work_item_links" ON "external_work_item_links";
        CREATE POLICY "sra_api_role_external_work_item_links" ON "external_work_item_links" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);
    END IF;
EXCEPTION
    WHEN insufficient_privilege THEN
        RAISE NOTICE 'Skipping v5 role grants/policy due to insufficient_privilege';
END
$$;
