-- Organization quote requests (orders over the online cap) and "one open checkout per organization"
SET lock_timeout = '5s';

-- 1. A checkout link can be reused while it is open: remember its address and the plan it was for
ALTER TABLE "organization_checkout_tokens"
    ADD COLUMN IF NOT EXISTS "checkoutUrl" TEXT,
    ADD COLUMN IF NOT EXISTS "configKey" TEXT;

-- 2. Quote requests from owners whose order is over the online limit
CREATE TABLE IF NOT EXISTS "organization_quote_requests" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestedByUserId" TEXT,
    "contactEmail" TEXT NOT NULL,
    "note" TEXT,
    "cycle" TEXT NOT NULL,
    "people" INTEGER NOT NULL,
    "serverRegion" TEXT,
    "totalCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organization_quote_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organization_quote_requests_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "organization_quote_requests_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "organization_quote_requests_organizationId_status_idx" ON "organization_quote_requests"("organizationId", "status");
CREATE INDEX IF NOT EXISTS "organization_quote_requests_status_createdAt_idx" ON "organization_quote_requests"("status", "createdAt");

-- 3. Match Supabase RLS posture
ALTER TABLE "organization_quote_requests" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "organization_quote_requests" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "organization_quote_requests" FROM authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON "organization_quote_requests" TO sra_api_role;

        DROP POLICY IF EXISTS "sra_api_role_organization_quote_requests" ON "organization_quote_requests";
        CREATE POLICY "sra_api_role_organization_quote_requests" ON "organization_quote_requests" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);
    END IF;
END $$;
