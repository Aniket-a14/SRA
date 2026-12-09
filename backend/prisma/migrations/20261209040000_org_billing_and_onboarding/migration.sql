-- Organization billing state, Dodo webhook idempotency log, and onboarding metadata
SET lock_timeout = '5s';

-- 1. Enums (idempotent)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OrgPlanTier') THEN
        CREATE TYPE "OrgPlanTier" AS ENUM ('TRIAL', 'TEAM', 'ORGANIZATION', 'ENTERPRISE');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OrgBillingStatus') THEN
        CREATE TYPE "OrgBillingStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'MANUAL');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OrgOnboardingStatus') THEN
        CREATE TYPE "OrgOnboardingStatus" AS ENUM ('NEEDS_SETUP', 'ACTIVE', 'SUSPENDED');
    END IF;
END $$;

-- 2. Tables
CREATE TABLE IF NOT EXISTS "organization_billing" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "planTier" "OrgPlanTier" NOT NULL DEFAULT 'TRIAL',
    "status" "OrgBillingStatus" NOT NULL DEFAULT 'TRIALING',
    "billingCycle" TEXT,
    "seatLimit" INTEGER NOT NULL DEFAULT 10,
    "dodoCustomerId" TEXT,
    "dodoSubscriptionId" TEXT,
    "dodoProductId" TEXT,
    "currentPeriodEnd" TIMESTAMP(3),
    "onboardingStatus" "OrgOnboardingStatus" NOT NULL DEFAULT 'NEEDS_SETUP',
    "opsNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_billing_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organization_billing_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_billing_organizationId_key" ON "organization_billing"("organizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "organization_billing_dodoSubscriptionId_key" ON "organization_billing"("dodoSubscriptionId");
CREATE INDEX IF NOT EXISTS "organization_billing_status_onboardingStatus_idx" ON "organization_billing"("status", "onboardingStatus");

CREATE TABLE IF NOT EXISTS "billing_webhook_events" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'DODO',
    "externalEventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "organizationId" TEXT,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_webhook_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "billing_webhook_events_externalEventId_key" ON "billing_webhook_events"("externalEventId");
CREATE INDEX IF NOT EXISTS "billing_webhook_events_eventType_processedAt_idx" ON "billing_webhook_events"("eventType", "processedAt");

-- 3. Backfill TRIAL rows for existing organizations so ops table is complete immediately
INSERT INTO "organization_billing" ("id", "organizationId", "planTier", "status", "seatLimit", "onboardingStatus")
SELECT gen_random_uuid()::text, o."id", 'TRIAL'::"OrgPlanTier", 'TRIALING'::"OrgBillingStatus", 10, 'NEEDS_SETUP'::"OrgOnboardingStatus"
FROM "organizations" o
WHERE NOT EXISTS (
    SELECT 1 FROM "organization_billing" b WHERE b."organizationId" = o."id"
);

-- 4. Match Supabase RLS posture
ALTER TABLE "organization_billing" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "billing_webhook_events" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "organization_billing", "billing_webhook_events" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "organization_billing", "billing_webhook_events" FROM authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON "organization_billing", "billing_webhook_events" TO sra_api_role;

        DROP POLICY IF EXISTS "sra_api_role_organization_billing" ON "organization_billing";
        CREATE POLICY "sra_api_role_organization_billing" ON "organization_billing" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_billing_webhook_events" ON "billing_webhook_events";
        CREATE POLICY "sra_api_role_billing_webhook_events" ON "billing_webhook_events" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);
    END IF;
END $$;
