SET lock_timeout = '5s';

-- Which of the user's own provider keys builds their search index. Null = the shared platform
-- indexing, which is every existing row, so nothing changes for anyone until they choose.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "indexingProvider" "AiProvider";
