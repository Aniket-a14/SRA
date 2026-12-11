-- Index the 16 foreign keys Supabase's performance advisor lists as having no covering index
-- (Linear ANI-11, lint 0001_unindexed_foreign_keys). Without one, a delete or key update on the
-- referenced row (usually a User) scans the whole referencing table, and joins on these columns
-- can't use an index. Names follow Prisma's default, matching the @@index entries in schema.prisma.
-- The tables are small, so a plain CREATE INDEX (brief write lock) is fine.

CREATE INDEX IF NOT EXISTS "admin_alert_acknowledgements_acknowledgedById_idx" ON "admin_alert_acknowledgements"("acknowledgedById");
CREATE INDEX IF NOT EXISTS "analysis_baselines_reviewedById_idx" ON "analysis_baselines"("reviewedById");
CREATE INDEX IF NOT EXISTS "analysis_baselines_submittedById_idx" ON "analysis_baselines"("submittedById");
CREATE INDEX IF NOT EXISTS "analysis_comments_authorId_idx" ON "analysis_comments"("authorId");
CREATE INDEX IF NOT EXISTS "analysis_comments_resolvedById_idx" ON "analysis_comments"("resolvedById");
CREATE INDEX IF NOT EXISTS "analysis_source_artifacts_projectId_idx" ON "analysis_source_artifacts"("projectId");
CREATE INDEX IF NOT EXISTS "analysis_suites_blueprintId_idx" ON "analysis_suites"("blueprintId");
CREATE INDEX IF NOT EXISTS "baseline_audit_events_actorId_idx" ON "baseline_audit_events"("actorId");
CREATE INDEX IF NOT EXISTS "organization_checkout_tokens_createdByUserId_idx" ON "organization_checkout_tokens"("createdByUserId");
CREATE INDEX IF NOT EXISTS "organization_invites_acceptedById_idx" ON "organization_invites"("acceptedById");
CREATE INDEX IF NOT EXISTS "organization_quote_requests_requestedByUserId_idx" ON "organization_quote_requests"("requestedByUserId");
CREATE INDEX IF NOT EXISTS "platform_admin_invites_acceptedById_idx" ON "platform_admin_invites"("acceptedById");
CREATE INDEX IF NOT EXISTS "platform_admin_invites_invitedById_idx" ON "platform_admin_invites"("invitedById");
CREATE INDEX IF NOT EXISTS "platform_admins_grantedById_idx" ON "platform_admins"("grantedById");
CREATE INDEX IF NOT EXISTS "platform_admins_revokedById_idx" ON "platform_admins"("revokedById");
CREATE INDEX IF NOT EXISTS "project_invites_invitedById_idx" ON "project_invites"("invitedById");

-- Drop the duplicate index on Terraform's remote-state table (Linear ANI-10, lint 0009_duplicate_index).
-- Terraform's pg backend creates the table with `name text UNIQUE`, which makes the
-- states_name_key constraint and its index, and then, unless skip_index_creation is set, a second,
-- identical unique index named states_by_name. states_name_key is the one to keep: it backs the
-- UNIQUE constraint. terraform/main.tf now sets skip_index_creation = true so `terraform init`
-- does not create states_by_name again. The schema only exists where Terraform state is kept, so
-- this does nothing on a fresh database.
DO $$
BEGIN
    IF to_regclass('terraform_remote_state.states_by_name') IS NOT NULL
       AND to_regclass('terraform_remote_state.states_name_key') IS NOT NULL THEN
        DROP INDEX terraform_remote_state.states_by_name;
    END IF;
END
$$;
