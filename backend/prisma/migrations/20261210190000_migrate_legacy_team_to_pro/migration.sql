-- Move existing paid $19 Team subscribers to Pro; ops grants without an end date stay as they are.
SET lock_timeout = '5s';

UPDATE "User" SET "plan" = 'PRO', "teamExtraSeats" = 0 WHERE "plan" = 'TEAM' AND "planSubscriptionId" IS NOT NULL AND "planPeriodEnd" IS NOT NULL;
