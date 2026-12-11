SET lock_timeout = '5s';

-- The day this person first started an organization trial. Survives deleting the organization,
-- so delete-and-recreate cannot buy a new 7 day trial. Null = never started one.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "orgTrialUsedAt" TIMESTAMP(3);

-- Everyone who owns an organization today has already had their trial.
UPDATE "User" u
SET "orgTrialUsedAt" = o.first_created
FROM (
    SELECT "ownerId", MIN("createdAt") AS first_created
    FROM "organizations"
    GROUP BY "ownerId"
) o
WHERE o."ownerId" = u.id AND u."orgTrialUsedAt" IS NULL;
