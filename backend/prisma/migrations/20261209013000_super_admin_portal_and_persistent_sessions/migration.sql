-- Super Admin Portal RBAC, invites, alert acknowledgements, and persistent session metadata
SET lock_timeout = '5s';

-- 1. User workspace capability + Session absolute ceiling
ALTER TABLE "User"
    ADD COLUMN IF NOT EXISTS "hasPersonalWorkspace" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Session"
    ADD COLUMN IF NOT EXISTS "absoluteExpiresAt" TIMESTAMP(3);

-- 2. Enums (idempotent)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PlatformAdminRole') THEN
        CREATE TYPE "PlatformAdminRole" AS ENUM ('FULL_ADMIN', 'VIEWER');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PlatformAdminStatus') THEN
        CREATE TYPE "PlatformAdminStatus" AS ENUM ('ACTIVE', 'REVOKED');
    END IF;
END $$;

-- 3. Tables
CREATE TABLE IF NOT EXISTS "platform_admins" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "PlatformAdminRole" NOT NULL DEFAULT 'VIEWER',
    "isBootstrap" BOOLEAN NOT NULL DEFAULT false,
    "status" "PlatformAdminStatus" NOT NULL DEFAULT 'ACTIVE',
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_admins_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "platform_admins_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "platform_admins_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "platform_admins_userId_key" ON "platform_admins"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "platform_admins_email_key" ON "platform_admins"("email");
CREATE INDEX IF NOT EXISTS "platform_admins_status_idx" ON "platform_admins"("status");

CREATE TABLE IF NOT EXISTS "platform_admin_invites" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "PlatformAdminRole" NOT NULL DEFAULT 'VIEWER',
    "tokenHash" TEXT NOT NULL,
    "invitedById" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_admin_invites_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_admin_invites_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "platform_admin_invites_acceptedById_fkey" FOREIGN KEY ("acceptedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "platform_admin_invites_tokenHash_key" ON "platform_admin_invites"("tokenHash");
CREATE INDEX IF NOT EXISTS "platform_admin_invites_email_revokedAt_acceptedAt_idx" ON "platform_admin_invites"("email", "revokedAt", "acceptedAt");

CREATE TABLE IF NOT EXISTS "admin_alert_acknowledgements" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "acknowledgedById" TEXT NOT NULL,
    "note" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_alert_acknowledgements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admin_alert_acknowledgements_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "admin_alert_acknowledgements_fingerprint_key" ON "admin_alert_acknowledgements"("fingerprint");
CREATE INDEX IF NOT EXISTS "admin_alert_acknowledgements_expiresAt_idx" ON "admin_alert_acknowledgements"("expiresAt");

-- 4. Match Supabase RLS posture
ALTER TABLE "platform_admins" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_admin_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_alert_acknowledgements" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "platform_admins", "platform_admin_invites", "admin_alert_acknowledgements" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "platform_admins", "platform_admin_invites", "admin_alert_acknowledgements" FROM authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON "platform_admins", "platform_admin_invites", "admin_alert_acknowledgements" TO sra_api_role;

        DROP POLICY IF EXISTS "sra_api_role_platform_admins" ON "platform_admins";
        CREATE POLICY "sra_api_role_platform_admins" ON "platform_admins" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_platform_admin_invites" ON "platform_admin_invites";
        CREATE POLICY "sra_api_role_platform_admin_invites" ON "platform_admin_invites" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);

        DROP POLICY IF EXISTS "sra_api_role_admin_alert_acknowledgements" ON "admin_alert_acknowledgements";
        CREATE POLICY "sra_api_role_admin_alert_acknowledgements" ON "admin_alert_acknowledgements" FOR ALL TO sra_api_role USING (true) WITH CHECK (true);
    END IF;
END $$;
