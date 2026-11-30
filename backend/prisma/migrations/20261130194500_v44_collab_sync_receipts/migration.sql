-- CreateTable
CREATE TABLE "collab_sync_receipts" (
    "id" TEXT NOT NULL,
    "collabDocId" TEXT NOT NULL,
    "docEpoch" TEXT NOT NULL,
    "clientRequestId" TEXT NOT NULL,
    "contentRevision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collab_sync_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "collab_sync_receipts_collabDocId_clientRequestId_key" ON "collab_sync_receipts"("collabDocId", "clientRequestId");

-- CreateIndex
CREATE INDEX "collab_sync_receipts_createdAt_idx" ON "collab_sync_receipts"("createdAt");

-- AddForeignKey
ALTER TABLE "collab_sync_receipts" ADD CONSTRAINT "collab_sync_receipts_collabDocId_fkey" FOREIGN KEY ("collabDocId") REFERENCES "analysis_collab_docs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Match Supabase RLS posture
ALTER TABLE "collab_sync_receipts" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON
            "collab_sync_receipts"
        TO sra_api_role;
        DROP POLICY IF EXISTS "sra_api_role_collab_sync_receipts" ON "collab_sync_receipts";
        CREATE POLICY "sra_api_role_collab_sync_receipts"
            ON "collab_sync_receipts"
            FOR ALL
            TO sra_api_role
            USING (true)
            WITH CHECK (true);
    END IF;
EXCEPTION
    WHEN insufficient_privilege THEN
        RAISE NOTICE 'Skipping collab_sync_receipts role grants/policy due to insufficient_privilege';
END
$$;
