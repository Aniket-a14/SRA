-- 7 day organization trial, and a ledger of analyses counted against a daily allowance.
SET lock_timeout = '5s';

-- 1. Trial end. Existing rows receive the default too, so every current organization gets a
--    fresh 7 days from the moment this runs instead of being cut off on deploy.
ALTER TABLE "organization_billing"
    ADD COLUMN IF NOT EXISTS "trialEndsAt" TIMESTAMP(3) DEFAULT (CURRENT_TIMESTAMP + interval '7 days');

-- 2. Organizations that never got a billing row are trials too.
INSERT INTO "organization_billing" ("id", "organizationId", "planTier", "status", "seatLimit", "onboardingStatus", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, o."id", 'TRIAL'::"OrgPlanTier", 'TRIALING'::"OrgBillingStatus", 10, 'NEEDS_SETUP'::"OrgOnboardingStatus", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "organizations" o
WHERE NOT EXISTS (SELECT 1 FROM "organization_billing" b WHERE b."organizationId" = o."id");

-- 3. Allowance ledger.
CREATE TABLE IF NOT EXISTS "analysis_allowance_uses" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "analysisId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "analysis_allowance_uses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "analysis_allowance_uses_userId_createdAt_idx" ON "analysis_allowance_uses"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "analysis_allowance_uses_createdAt_idx" ON "analysis_allowance_uses"("createdAt");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'analysis_allowance_uses_userId_fkey') THEN
        ALTER TABLE "analysis_allowance_uses"
            ADD CONSTRAINT "analysis_allowance_uses_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
