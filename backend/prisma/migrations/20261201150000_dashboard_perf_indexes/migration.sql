-- Dashboard and list query performance composite indexes
-- Idempotent DDL safe for re-runs alongside Prisma schema.

CREATE INDEX IF NOT EXISTS "Analysis_rootId_version_idx"
    ON "Analysis"("rootId", "version" DESC);

CREATE INDEX IF NOT EXISTS "Analysis_projectId_status_createdAt_idx"
    ON "Analysis"("projectId", "status", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "Analysis_userId_status_createdAt_idx"
    ON "Analysis"("userId", "status", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "Project_userId_updatedAt_idx"
    ON "Project"("userId", "updatedAt" DESC);

CREATE INDEX IF NOT EXISTS "Project_teamId_updatedAt_idx"
    ON "Project"("teamId", "updatedAt" DESC);
