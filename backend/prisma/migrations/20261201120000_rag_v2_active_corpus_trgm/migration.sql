-- RAG v2: Active-Corpus Revisioning, Clean chunkText Indexing, pg_trgm, and Graph Constraints
-- Expand-safe and idempotent DDL.

CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- 1. KnowledgeChunk active lifecycle, project denormalization, clean plain text, and model identity
ALTER TABLE "KnowledgeChunk"
    ADD COLUMN IF NOT EXISTS "projectId" TEXT,
    ADD COLUMN IF NOT EXISTS "chunkText" TEXT,
    ADD COLUMN IF NOT EXISTS "chunkIndex" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "supersededAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT;

-- Backfill projectId from Analysis and normalize legacy qualityScore values (> 1) to [0, 1]
UPDATE "KnowledgeChunk" kc
SET "projectId" = a."projectId"
FROM "Analysis" a
WHERE kc."sourceAnalysisId" = a.id
  AND kc."projectId" IS NULL
  AND a."projectId" IS NOT NULL;

UPDATE "KnowledgeChunk"
SET "qualityScore" = CASE
    WHEN "qualityScore" > 10 THEN LEAST(1.0, GREATEST(0.0, "qualityScore" / 100.0))
    WHEN "qualityScore" > 1 THEN LEAST(1.0, GREATEST(0.0, "qualityScore" / 10.0))
    ELSE "qualityScore"
END
WHERE "qualityScore" IS NOT NULL
  AND "qualityScore" > 1;

-- Rebuild stored tsvector over COALESCE("chunkText", content::text) so new chunks avoid indexing JSON keys
ALTER TABLE "KnowledgeChunk"
    DROP COLUMN IF EXISTS "contentSearch",
    ADD COLUMN "contentSearch" tsvector
    GENERATED ALWAYS AS (to_tsvector('english', COALESCE("chunkText", content::text))) STORED;

CREATE INDEX IF NOT EXISTS "KnowledgeChunk_contentSearch_gin_idx"
    ON "KnowledgeChunk" USING gin ("contentSearch");

CREATE INDEX IF NOT EXISTS "KnowledgeChunk_chunkText_trgm_idx"
    ON "KnowledgeChunk" USING gin ("chunkText" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "KnowledgeChunk_isActive_projectId_createdAt_idx"
    ON "KnowledgeChunk"("isActive", "projectId", "createdAt");

CREATE INDEX IF NOT EXISTS "KnowledgeChunk_sourceAnalysisId_isActive_idx"
    ON "KnowledgeChunk"("sourceAnalysisId", "isActive");

-- 2. GraphNode trigram index & GraphEdge project/revision/uniqueness hardening
CREATE INDEX IF NOT EXISTS "GraphNode_name_trgm_idx"
    ON "GraphNode" USING gin ("name" gin_trgm_ops);

ALTER TABLE "GraphEdge"
    ADD COLUMN IF NOT EXISTS "projectId" TEXT,
    ADD COLUMN IF NOT EXISTS "sourceAnalysisId" TEXT,
    ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;

UPDATE "GraphEdge" ge
SET "projectId" = gn."projectId"
FROM "GraphNode" gn
WHERE ge."sourceId" = gn.id
  AND ge."projectId" IS NULL;

DELETE FROM "GraphEdge" a
USING "GraphEdge" b
WHERE a.id > b.id
  AND a."sourceId" = b."sourceId"
  AND a."targetId" = b."targetId"
  AND a.relation = b.relation;

CREATE UNIQUE INDEX IF NOT EXISTS "GraphEdge_sourceId_targetId_relation_key"
    ON "GraphEdge"("sourceId", "targetId", "relation");

CREATE INDEX IF NOT EXISTS "GraphEdge_projectId_isActive_idx"
    ON "GraphEdge"("projectId", "isActive");

-- 3. SemanticPipelineCache project scoping
ALTER TABLE "SemanticPipelineCache"
    ADD COLUMN IF NOT EXISTS "projectId" TEXT;

CREATE INDEX IF NOT EXISTS "SemanticPipelineCache_user_project_section_hash_idx"
    ON "SemanticPipelineCache"("userId", "projectId", "sectionName", "draftHash");
