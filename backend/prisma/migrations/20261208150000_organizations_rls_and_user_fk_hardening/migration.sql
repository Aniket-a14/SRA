-- Follow-up to 20261208140000: row level security for the eight tables it created, foreign keys
-- that stop a user delete from cascading away shared data, and the index names and column
-- defaults schema.prisma expects. Kept separate because the first file may already be applied.
-- Idempotent: after a failure, `prisma migrate resolve --rolled-back` this migration and redeploy.
SET lock_timeout = '5s';

-- 1. Match the Supabase RLS posture of the other public tables
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "org_provider_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "document_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "document_suite_blueprints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "analysis_suites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cross_doc_requirement_traces" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON
            "organizations",
            "organization_members",
            "organization_invites",
            "org_provider_keys",
            "document_templates",
            "document_suite_blueprints",
            "analysis_suites",
            "cross_doc_requirement_traces"
        FROM anon;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON
            "organizations",
            "organization_members",
            "organization_invites",
            "org_provider_keys",
            "document_templates",
            "document_suite_blueprints",
            "analysis_suites",
            "cross_doc_requirement_traces"
        FROM authenticated;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            "organizations",
            "organization_members",
            "organization_invites",
            "org_provider_keys",
            "document_templates",
            "document_suite_blueprints",
            "analysis_suites",
            "cross_doc_requirement_traces"
        TO sra_api_role;

        DROP POLICY IF EXISTS "sra_api_role_organizations" ON "organizations";
        CREATE POLICY "sra_api_role_organizations" ON "organizations" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_organization_members" ON "organization_members";
        CREATE POLICY "sra_api_role_organization_members" ON "organization_members" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_organization_invites" ON "organization_invites";
        CREATE POLICY "sra_api_role_organization_invites" ON "organization_invites" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_org_provider_keys" ON "org_provider_keys";
        CREATE POLICY "sra_api_role_org_provider_keys" ON "org_provider_keys" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_document_templates" ON "document_templates";
        CREATE POLICY "sra_api_role_document_templates" ON "document_templates" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_document_suite_blueprints" ON "document_suite_blueprints";
        CREATE POLICY "sra_api_role_document_suite_blueprints" ON "document_suite_blueprints" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_analysis_suites" ON "analysis_suites";
        CREATE POLICY "sra_api_role_analysis_suites" ON "analysis_suites" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_cross_doc_requirement_traces" ON "cross_doc_requirement_traces";
        CREATE POLICY "sra_api_role_cross_doc_requirement_traces" ON "cross_doc_requirement_traces" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);
    END IF;
EXCEPTION
    WHEN insufficient_privilege THEN
        RAISE NOTICE 'Skipping organization role grants/policy due to insufficient_privilege';
END
$$;
COMMIT;

-- 2. Index names and defaults as Prisma derives them from schema.prisma
ALTER INDEX IF EXISTS "cross_doc_requirement_traces_unique_edge_key" RENAME TO "cross_doc_requirement_traces_suiteId_upstreamAnalysisId_ups_key";
ALTER INDEX IF EXISTS "cross_doc_requirement_traces_upstreamAnalysisId_upstreamReqId_i" RENAME TO "cross_doc_requirement_traces_upstreamAnalysisId_upstreamReq_idx";
ALTER INDEX IF EXISTS "cross_doc_requirement_traces_downstreamAnalysisId_downstreamReq" RENAME TO "cross_doc_requirement_traces_downstreamAnalysisId_downstrea_idx";

ALTER TABLE "organizations" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "organization_members" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "org_provider_keys" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "document_templates" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "document_suite_blueprints" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "analysis_suites" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "cross_doc_requirement_traces" ALTER COLUMN "updatedAt" DROP DEFAULT;
COMMIT;

-- 3. Foreign keys: replaced NOT VALID, then validated without blocking writes
ALTER TABLE "analysis_suites" ALTER COLUMN "createdById" DROP NOT NULL;
ALTER TABLE "analysis_suites"
    DROP CONSTRAINT IF EXISTS "analysis_suites_createdById_fkey",
    ADD CONSTRAINT "analysis_suites_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
COMMIT;

ALTER TABLE "organizations"
    DROP CONSTRAINT IF EXISTS "organizations_ownerId_fkey",
    ADD CONSTRAINT "organizations_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
COMMIT;

ALTER TABLE "Project"
    DROP CONSTRAINT IF EXISTS "Project_userId_fkey",
    ADD CONSTRAINT "Project_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
COMMIT;

ALTER TABLE "analysis_suites" VALIDATE CONSTRAINT "analysis_suites_createdById_fkey";
COMMIT;
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_ownerId_fkey";
COMMIT;
ALTER TABLE "Project" VALIDATE CONSTRAINT "Project_userId_fkey";
COMMIT;

-- Content hash of the upstream requirement at link time, for suspect detection on read.
ALTER TABLE "cross_doc_requirement_traces" ADD COLUMN IF NOT EXISTS "upstreamFingerprint" TEXT;

RESET lock_timeout;
