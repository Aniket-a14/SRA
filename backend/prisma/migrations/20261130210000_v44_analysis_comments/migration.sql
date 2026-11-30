-- CreateEnum
CREATE TYPE "CommentStatus" AS ENUM ('OPEN', 'RESOLVED', 'ORPHANED');

-- CreateTable
CREATE TABLE "analysis_comments" (
    "id" TEXT NOT NULL,
    "analysisId" TEXT NOT NULL,
    "parentId" TEXT,
    "sectionId" TEXT NOT NULL,
    "fieldPath" TEXT,
    "anchorQuote" TEXT,
    "anchorStartRel" TEXT,
    "anchorEndRel" TEXT,
    "anchorEpoch" TEXT,
    "body" TEXT NOT NULL,
    "status" "CommentStatus" NOT NULL DEFAULT 'OPEN',
    "authorId" TEXT,
    "authorName" TEXT NOT NULL DEFAULT 'Collaborator',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "analysis_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "analysis_comments_analysisId_status_createdAt_idx" ON "analysis_comments"("analysisId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "analysis_comments_analysisId_sectionId_idx" ON "analysis_comments"("analysisId", "sectionId");

-- CreateIndex
CREATE INDEX "analysis_comments_parentId_idx" ON "analysis_comments"("parentId");

-- AddForeignKey
ALTER TABLE "analysis_comments" ADD CONSTRAINT "analysis_comments_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_comments" ADD CONSTRAINT "analysis_comments_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "analysis_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_comments" ADD CONSTRAINT "analysis_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_comments" ADD CONSTRAINT "analysis_comments_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Match Supabase RLS posture
ALTER TABLE "analysis_comments" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            "analysis_comments"
        TO sra_api_role;
        DROP POLICY IF EXISTS "sra_api_role_analysis_comments" ON "analysis_comments";
        CREATE POLICY "sra_api_role_analysis_comments"
            ON "analysis_comments"
            FOR ALL
            TO sra_api_role
            USING (true)
            WITH CHECK (true);
    END IF;
EXCEPTION
    WHEN insufficient_privilege THEN
        RAISE NOTICE 'Skipping analysis_comments role grants/policy due to insufficient_privilege';
END
$$;
