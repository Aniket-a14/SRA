SET lock_timeout = '5s';

-- 1. One row per reminder email already sent, so the daily job never sends the same one twice.
CREATE TABLE IF NOT EXISTS "billing_reminder_log" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "marker" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_reminder_log_pkey" PRIMARY KEY ("id")
);

-- 2. A reminder is named by what it is about and when: sending it twice is a unique violation.
CREATE UNIQUE INDEX IF NOT EXISTS "billing_reminder_log_kind_subjectId_marker_key" ON "billing_reminder_log"("kind", "subjectId", "marker");

-- 3. Match Supabase RLS posture
ALTER TABLE "billing_reminder_log" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "billing_reminder_log" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "billing_reminder_log" FROM authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON "billing_reminder_log" TO sra_api_role;

        DROP POLICY IF EXISTS "sra_api_role_billing_reminder_log" ON "billing_reminder_log";
        CREATE POLICY "sra_api_role_billing_reminder_log" ON "billing_reminder_log" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);
    END IF;
END $$;
