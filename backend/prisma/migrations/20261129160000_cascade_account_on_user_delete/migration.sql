-- Cascade Account deletions when a User is erased (matches User -> Project/Session/ApiKey cascade
-- and prevents FK violations during GDPR hard-deletion of OAuth users).
ALTER TABLE "Account" DROP CONSTRAINT IF EXISTS "Account_userId_fkey";
ALTER TABLE "Account"
    ADD CONSTRAINT "Account_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
