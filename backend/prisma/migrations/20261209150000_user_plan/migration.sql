-- Individual plan on the user row: PERSONAL (free, daily cap on new analyses) or TEAM (unlimited).
SET lock_timeout = '5s';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'UserPlan') THEN
        CREATE TYPE "UserPlan" AS ENUM ('PERSONAL', 'TEAM');
    END IF;
END $$;

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "plan" "UserPlan" NOT NULL DEFAULT 'PERSONAL';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "planPeriodEnd" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "planSubscriptionId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "User_planSubscriptionId_key" ON "User"("planSubscriptionId");
