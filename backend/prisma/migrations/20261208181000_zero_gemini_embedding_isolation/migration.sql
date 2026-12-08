-- Track embeddingModel on Analysis (vectorSignature) and SemanticPipelineCache (embedding)
-- so mixed vector coordinate spaces (legacy Gemini vs. BGE-base-en-v1.5 vs. OpenAI/Voyage 768d)
-- are strictly isolated during cosine similarity (<=>) queries.

ALTER TABLE "Analysis"
    ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT;

ALTER TABLE "SemanticPipelineCache"
    ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT;

CREATE INDEX IF NOT EXISTS "Analysis_isFinalized_embeddingModel_idx"
    ON "Analysis"("isFinalized", "embeddingModel");

CREATE INDEX IF NOT EXISTS "SemanticPipelineCache_userId_sectionName_draftHash_embeddingModel_idx"
    ON "SemanticPipelineCache"("userId", "sectionName", "draftHash", "embeddingModel");
