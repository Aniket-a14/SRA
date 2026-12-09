-- Add IN_PROGRESS onboarding state and 24-48h setup intake columns to organization_billing
SET lock_timeout = '5s';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OrgOnboardingStatus')
       AND NOT EXISTS (
           SELECT 1
           FROM pg_enum e
           JOIN pg_type t ON t.oid = e.enumtypid
           WHERE t.typname = 'OrgOnboardingStatus'
             AND e.enumlabel = 'IN_PROGRESS'
       ) THEN
        ALTER TYPE "OrgOnboardingStatus" ADD VALUE 'IN_PROGRESS' AFTER 'NEEDS_SETUP';
    END IF;
END $$;

ALTER TABLE "organization_billing"
    ADD COLUMN IF NOT EXISTS "opsContactEmail" TEXT,
    ADD COLUMN IF NOT EXISTS "intakeJson" JSONB,
    ADD COLUMN IF NOT EXISTS "intakeSubmittedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "estimatedReadyAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "activatedAt" TIMESTAMP(3);
