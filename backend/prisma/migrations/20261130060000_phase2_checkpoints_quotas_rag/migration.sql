-- Phase 2: State Separation, Quota Atomicity, RAG Scaling & Semantic Cache Isolation
-- All DDL changes are expand-safe and idempotent.

-- 1. Analysis integer optimistic CAS + standalone AnalysisCheckpoint table
ALTER TABLE "Analysis"
    ADD COLUMN IF NOT EXISTS "stateVersion" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "AnalysisCheckpoint" (
    "id" TEXT NOT NULL,
    "analysisId" TEXT NOT NULL,
    "stage" TEXT,
    "dispatchId" TEXT,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalysisCheckpoint_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AnalysisCheckpoint_analysisId_fkey"
        FOREIGN KEY ("analysisId") REFERENCES "Analysis"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "AnalysisCheckpoint_analysisId_key" ON "AnalysisCheckpoint"("analysisId");
CREATE INDEX IF NOT EXISTS "AnalysisCheckpoint_analysisId_idx" ON "AnalysisCheckpoint"("analysisId");

ALTER TABLE "AnalysisCheckpoint" ENABLE ROW LEVEL SECURITY;

-- Backfill any active/resumable embedded checkpoints out of Analysis.metadata into AnalysisCheckpoint
INSERT INTO "AnalysisCheckpoint" ("id", "analysisId", "stage", "dispatchId", "payload", "createdAt", "updatedAt")
SELECT
    gen_random_uuid()::text,
    a.id,
    a.metadata->>'checkpointStage',
    a.metadata->>'workerDispatchId',
    a.metadata->'checkpoint',
    a."createdAt",
    a."updatedAt"
FROM "Analysis" a
WHERE a.metadata ? 'checkpoint'
  AND jsonb_typeof(a.metadata->'checkpoint') = 'object'
ON CONFLICT ("analysisId") DO NOTHING;

-- 2. ModelQuotaState token window limits and exhaustion classification
ALTER TABLE "ModelQuotaState"
    ADD COLUMN IF NOT EXISTS "tokensLimit" INTEGER,
    ADD COLUMN IF NOT EXISTS "tokenResetsAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "exhaustionKind" TEXT;

-- 3. Stored tsvector + GIN index + composite tenant/time index on KnowledgeChunk
ALTER TABLE "KnowledgeChunk"
    ADD COLUMN IF NOT EXISTS "contentSearch" tsvector
    GENERATED ALWAYS AS (to_tsvector('english', content::text)) STORED;

CREATE INDEX IF NOT EXISTS "KnowledgeChunk_contentSearch_gin_idx"
    ON "KnowledgeChunk" USING gin ("contentSearch");

CREATE INDEX IF NOT EXISTS "KnowledgeChunk_userId_createdAt_idx"
    ON "KnowledgeChunk"("userId", "createdAt");

-- 4. Model/draft isolation columns + retention index on SemanticPipelineCache
ALTER TABLE "SemanticPipelineCache"
    ADD COLUMN IF NOT EXISTS "modelProvider" TEXT,
    ADD COLUMN IF NOT EXISTS "modelName" TEXT,
    ADD COLUMN IF NOT EXISTS "promptVersion" TEXT,
    ADD COLUMN IF NOT EXISTS "draftHash" TEXT;

CREATE INDEX IF NOT EXISTS "SemanticPipelineCache_scope_idx"
    ON "SemanticPipelineCache"("userId", "sectionName", "modelProvider", "modelName", "draftHash");

CREATE INDEX IF NOT EXISTS "SemanticPipelineCache_lastHitAt_idx"
    ON "SemanticPipelineCache"("lastHitAt");
