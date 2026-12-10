-- Remember the period a refund or dispute took back, so a webhook for that period cannot restore it.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "planRevokedThrough" TIMESTAMP(3);
