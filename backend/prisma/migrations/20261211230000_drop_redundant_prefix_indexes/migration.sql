-- Drop single-column (or shorter) indexes whose columns are the leading columns of another index
-- or unique constraint on the same table. A btree on (a, b, ...) answers every lookup and sort on
-- (a) that a btree on (a) alone does, so these only cost writes and space. Each line names the
-- index that still covers it. Checked against production on 2026-12-11: every covering index
-- exists there. tests/unit/schema_redundant_indexes.test.js keeps new ones from coming back.

DROP INDEX IF EXISTS "Analysis_userId_idx";                     -- (userId, status, createdAt DESC)
DROP INDEX IF EXISTS "Analysis_rootId_idx";                     -- unique (rootId, version)
DROP INDEX IF EXISTS "Analysis_projectId_idx";                  -- (projectId, status, createdAt DESC)
DROP INDEX IF EXISTS "Project_userId_idx";                      -- (userId, updatedAt DESC)
DROP INDEX IF EXISTS "Project_teamId_idx";                      -- (teamId, updatedAt DESC)
DROP INDEX IF EXISTS "Project_organizationId_idx";              -- (organizationId, updatedAt DESC)
DROP INDEX IF EXISTS "KnowledgeChunk_userId_idx";               -- (userId, createdAt)
DROP INDEX IF EXISTS "KnowledgeChunk_sourceAnalysisId_idx";     -- (sourceAnalysisId, isActive)
DROP INDEX IF EXISTS "GraphNode_projectId_idx";                 -- unique (projectId, name, type)
DROP INDEX IF EXISTS "GraphEdge_sourceId_idx";                  -- unique (sourceId, targetId, relation)
DROP INDEX IF EXISTS "UserProviderKey_userId_idx";              -- unique (userId, provider)
DROP INDEX IF EXISTS "ModelQuotaState_userId_idx";              -- unique (userId, provider, modelName)
DROP INDEX IF EXISTS "SemanticPipelineCache_userId_sectionName_idx"; -- (userId, sectionName, draftHash, embeddingModel)
DROP INDEX IF EXISTS "org_provider_keys_organizationId_idx";    -- unique (organizationId, provider)
