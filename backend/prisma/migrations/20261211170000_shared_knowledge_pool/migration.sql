SET lock_timeout = '5s';

-- Shared knowledge pool (Personal and Pro). Additive only: nothing existing is shared.
--
-- KnowledgeChunk.sharedPool starts false for every existing chunk, so the pool starts empty and
-- fills only from documents finalized after this ships.
ALTER TABLE "KnowledgeChunk" ADD COLUMN IF NOT EXISTS "sharedPool" BOOLEAN NOT NULL DEFAULT false;

-- Reading the pool is on for everyone. Contributing is off for accounts that already exist (nobody
-- agreed to it when they signed up) and on for accounts created from now on.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "usePool" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "contributeToPool" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ALTER COLUMN "contributeToPool" SET DEFAULT true;
