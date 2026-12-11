-- Move pg_trgm out of the public schema (Linear ANI-9; Supabase lint 0014_extension_in_public).
--
-- Supabase keeps extensions in the `extensions` schema, and its roles (postgres included, which
-- is what the app connects as) already have `extensions` on their search_path. That is why the
-- unqualified `vector` type works there today, and why the unqualified similarity() and `%` calls
-- in ragService.js and graphService.js keep working after this move.
--
-- The trigram indexes ("GraphNode_name_trgm_idx", "KnowledgeChunk_chunkText_trgm_idx") need no
-- change: an index refers to its operator class by object id, not by schema name, and
-- ALTER EXTENSION ... SET SCHEMA moves that operator class along with the rest of the extension.
--
-- The move only runs where an `extensions` schema already exists (Supabase). On a plain Postgres
-- database, such as the CI migration check or a local Docker database, there is no such schema
-- and nothing has it on the search_path, so moving pg_trgm there would break trigram search; it
-- is left where it is.
--
-- On Supabase the extension is owned by supabase_admin, and the migration runs as postgres. Supabase
-- documents `ALTER EXTENSION ... SET SCHEMA extensions` as the fix for this lint, but if the move is
-- refused for lack of privilege the migration logs a notice and carries on, so a refusal can never
-- leave a failed migration blocking the ones after it. Supabase's security advisor shows whether
-- the move happened.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions')
       AND EXISTS (
           SELECT 1
           FROM pg_extension e
           JOIN pg_namespace n ON n.oid = e.extnamespace
           WHERE e.extname = 'pg_trgm' AND n.nspname = 'public'
       ) THEN
        BEGIN
            ALTER EXTENSION pg_trgm SET SCHEMA extensions;
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'pg_trgm stays in public: % (move it from the Supabase SQL editor)', SQLERRM;
        END;
    END IF;
END
$$;
