-- Self-serve Organization checkout: additive columns on organization_billing and one-time checkout tokens
SET lock_timeout = '5s';

-- 1. Nullable additive columns on organization_billing (safe while old code runs)
ALTER TABLE "organization_billing"
    ADD COLUMN IF NOT EXISTS "dedicatedServerRegion" TEXT,
    ADD COLUMN IF NOT EXISTS "planRevokedThrough" TIMESTAMP(3);

-- 2. Single-use checkout tokens created server-side per organization checkout attempt
CREATE TABLE IF NOT EXISTS "organization_checkout_tokens" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "tokenHash" TEXT NOT NULL,
    "dodoSessionId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "usedBySubscriptionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_checkout_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organization_checkout_tokens_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "organization_checkout_tokens_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_checkout_tokens_tokenHash_key" ON "organization_checkout_tokens"("tokenHash");
CREATE INDEX IF NOT EXISTS "organization_checkout_tokens_organizationId_expiresAt_idx" ON "organization_checkout_tokens"("organizationId", "expiresAt");

-- 3. Match Supabase RLS posture
ALTER TABLE "organization_checkout_tokens" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "organization_checkout_tokens" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "organization_checkout_tokens" FROM authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON "organization_checkout_tokens" TO sra_api_role;

        DROP POLICY IF EXISTS "sra_api_role_organization_checkout_tokens" ON "organization_checkout_tokens";
        CREATE POLICY "sra_api_role_organization_checkout_tokens" ON "organization_checkout_tokens" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);
    END IF;
END $$;
