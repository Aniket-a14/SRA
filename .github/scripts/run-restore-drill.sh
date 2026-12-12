#!/usr/bin/env bash
# The whole restore drill, in one place so the nightly backup workflow and the CI job that
# exercises it run the same code. Run from backend/ with the drill database in DIRECT_URL
# (never production) and the backup encryption variables set.
#
#   bash ../.github/scripts/run-restore-drill.sh <backup file name in BACKUP_DIR>
#
# 1. read from the backup what it needs (extensions and their schemas, policy roles, table count)
# 2. build the drill database that way
# 3. restore only the public schema, as production's backups are restored
# 4. require every public table the backup holds to be back, exactly
set -euo pipefail

BACKUP_NAME=${1:?usage: run-restore-drill.sh <backup file name>}
: "${DIRECT_URL:?DIRECT_URL must point at the ephemeral drill database}"
# backup-cli loads backend/.env, which does not override what is already set. Pin DATABASE_URL to
# the drill database too, so a DATABASE_URL in that file (production, on a developer machine) can
# never be the database this drill reads, inspects or restores into.
export DATABASE_URL="$DIRECT_URL"
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
INSPECT=$(mktemp)
trap 'rm -f "$INSPECT"' EXIT

# The logger shares stdout, so keep only the tagged lines. pipefail makes a failed inspect fail the
# step, and so does a run that prints no tagged line at all (grep exits 1).
node scripts/backup-cli.js inspect "$BACKUP_NAME" | grep -E $'^(EXTENSION|ROLE|TABLES)\t' > "$INSPECT"
cat "$INSPECT"

bash "$HERE/prepare-restore-drill.sh" "$INSPECT"

node scripts/backup-cli.js restore "$BACKUP_NAME" --yes --schema public --no-owner

# Tables that belong to an extension (postgis' spatial_ref_sys, for one) are created by the
# extension, not restored, and the dump's table of contents does not list them.
EXPECTED=$(awk -F'\t' '$1=="TABLES" {print $2}' "$INSPECT")
TABLE_COUNT=$(psql "$DIRECT_URL" -Atc "
  SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e');")
echo "Restored public tables: $TABLE_COUNT (backup holds $EXPECTED)"
[ "${EXPECTED:-0}" -ge 15 ] || { echo "Backup lists only ${EXPECTED:-0} public tables, expected at least 15"; exit 1; }
[ "$TABLE_COUNT" -eq "$EXPECTED" ] || { echo "Restored $TABLE_COUNT public tables but the backup holds $EXPECTED"; exit 1; }
