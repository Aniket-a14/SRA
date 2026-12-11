#!/usr/bin/env bash
# Builds the throwaway restore-drill database the way production is, from what the backup itself
# says it needs: `node scripts/backup-cli.js inspect <backup>` output, passed as the first argument
# (lines "EXTENSION<TAB>name<TAB>schema" and "TABLES<TAB>count").
#
# The drill used to hardcode where each extension lives. Migration 20261211180000 moved pg_trgm
# to `extensions`, the dump started writing `extensions.gin_trgm_ops`, the hardcoded drill still
# had pg_trgm in `public`, and pg_restore failed. Reading the dump removes that whole class.
#
# Needs DIRECT_URL (the drill database, never production) and psql on PATH.
set -euo pipefail

INSPECT_FILE=${1:?usage: prepare-restore-drill.sh <inspect-output-file>}
: "${DIRECT_URL:?DIRECT_URL must point at the ephemeral drill database}"

# The application schema cannot be created without the vector type. If the dump does not list it,
# parsing failed or the backup is wrong: stop here rather than restore into a half-built database.
if ! awk -F'\t' '$1=="EXTENSION" && $2=="vector" {found=1} END {exit !found}' "$INSPECT_FILE"; then
  echo "::error::The backup lists no 'vector' extension. Expected it from 'backup-cli.js inspect'; got:"
  cat "$INSPECT_FILE"
  exit 1
fi

created=0
while IFS=$'\t' read -r tag name schema; do
  [ "$tag" = "EXTENSION" ] || continue
  # Extensions the drill image does not ship (Supabase-only ones such as pg_graphql) are skipped
  # with a notice. Nothing in `public` depends on them; if something did, pg_restore fails below.
  available=$(psql "$DIRECT_URL" -Atq -v ext="$name" <<< "SELECT count(*) FROM pg_available_extensions WHERE name = :'ext'")
  if [ "$available" != "1" ]; then
    echo "Skipping extension '$name' (schema $schema): not available in the drill image"
    continue
  fi
  psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -v ext="$name" -v sch="$schema" -q <<'SQL'
SELECT format('CREATE SCHEMA IF NOT EXISTS %I', :'sch') \gexec
SELECT format('GRANT USAGE ON SCHEMA %I TO PUBLIC', :'sch') \gexec
SELECT format('CREATE EXTENSION IF NOT EXISTS %I SCHEMA %I', :'ext', :'sch') \gexec
SQL
  echo "Created extension '$name' in schema '$schema'"
  created=$((created + 1))
done < "$INSPECT_FILE"

[ "$created" -ge 1 ] || { echo "::error::No extension could be created in the drill database"; exit 1; }

# Roles the dump's grants refer to, and the search_path production's roles use.
psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
SELECT format('ALTER DATABASE %I SET search_path TO public, extensions', current_database()) \gexec
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_api_role') THEN CREATE ROLE sra_api_role NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sra_worker_role') THEN CREATE ROLE sra_worker_role NOLOGIN; END IF;
END $$;
SQL
