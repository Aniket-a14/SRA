-- Restore HNSW vector indexes across all 768d embedding columns (idempotent)
-- These raw SQL indexes are not representable in schema.prisma directly and can be
-- dropped if `prisma db push` is run; restoring via a tracked migration keeps live DB
-- and fresh CI environments aligned.
CREATE INDEX IF NOT EXISTS "Analysis_vectorSignature_hnsw_idx"
    ON "Analysis" USING hnsw ("vectorSignature" vector_cosine_ops) WITH (m = 16, ef_construction = 64);

CREATE INDEX IF NOT EXISTS "KnowledgeChunk_embedding_hnsw_idx"
    ON "KnowledgeChunk" USING hnsw ("embedding" vector_cosine_ops) WITH (m = 16, ef_construction = 64);

CREATE INDEX IF NOT EXISTS "SemanticPipelineCache_embedding_hnsw_idx"
    ON "SemanticPipelineCache" USING hnsw ("embedding" vector_cosine_ops) WITH (m = 16, ef_construction = 64);

-- Defense-in-depth: enable Row Level Security on all application tables in public.
-- Express/Prisma connects as the `postgres` role (table owner + BYPASSRLS), while
-- PostgREST `anon` and `authenticated` roles remain denied by default.
ALTER TABLE "Account" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Analysis" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ApiKey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChatMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GraphEdge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GraphNode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "KnowledgeChunk" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ModelQuotaState" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Project" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "QualityMetricRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SemanticPipelineCache" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserProviderKey" ENABLE ROW LEVEL SECURITY;
