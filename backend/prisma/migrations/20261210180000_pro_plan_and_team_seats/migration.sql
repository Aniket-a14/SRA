-- Add PRO to UserPlan and teamExtraSeats on User for Team add-on seats.
SET lock_timeout = '5s';

-- AlterEnum
ALTER TYPE "UserPlan" ADD VALUE IF NOT EXISTS 'PRO';

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "teamExtraSeats" INTEGER NOT NULL DEFAULT 0;
