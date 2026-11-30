-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'RETRY', 'PUBLISHED', 'DEAD');

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "aggregateType" TEXT NOT NULL DEFAULT 'analysis',
    "aggregateId" TEXT NOT NULL,
    "dispatchId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "payload" JSONB NOT NULL,
    "traceparent" TEXT,
    "tracestate" TEXT,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedBy" TEXT,
    "lockedUntil" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_dispatchId_key" ON "outbox_events"("dispatchId");

-- CreateIndex
CREATE INDEX "outbox_events_status_availableAt_createdAt_idx" ON "outbox_events"("status", "availableAt", "createdAt");

-- CreateIndex
CREATE INDEX "outbox_events_aggregateId_idx" ON "outbox_events"("aggregateId");

-- Partial ready index for FOR UPDATE SKIP LOCKED relay polling
CREATE INDEX IF NOT EXISTS "outbox_ready_idx"
  ON "outbox_events" ("availableAt", "createdAt")
  WHERE "status" IN ('PENDING', 'RETRY');

-- Enable Row Level Security to match Supabase posture
ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;

-- Best-effort least-privilege Postgres roles (no-op gracefully if hosted Postgres restricts CREATEROLE)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        CREATE ROLE sra_api_role NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_worker_role') THEN
        CREATE ROLE sra_worker_role NOLOGIN;
    END IF;

    GRANT USAGE ON SCHEMA public TO sra_api_role, sra_worker_role;

    -- API role manages identity, projects, sessions, API keys, quotas, analyses, and outbox
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sra_api_role;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sra_api_role;

    -- Worker role writes only pipeline/knowledge/outbox state; barred from mutating User/Session/RefreshToken/ApiKey
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO sra_worker_role;
    GRANT INSERT, UPDATE, DELETE ON
        "Analysis",
        "AnalysisCheckpoint",
        "ModelQuotaState",
        "KnowledgeChunk",
        "GraphNode",
        "GraphEdge",
        "SemanticPipelineCache",
        "QualityMetricRecord",
        "outbox_events"
    TO sra_worker_role;
    REVOKE INSERT, UPDATE, DELETE ON "User", "Session", "Account", "ApiKey" FROM sra_worker_role;
EXCEPTION
    WHEN insufficient_privilege THEN
        RAISE NOTICE 'Skipping role creation/grants due to insufficient_privilege in managed Postgres';
END
$$;
