#!/usr/bin/env bash
# Retrieval eval on a throwaway pgvector database. Needs Docker and the Cloudflare embedding
# credentials in backend/.env (only those are read). Uses synthetic text and free-tier quota.
#
#   backend/evals/retrieval/run.sh                 # this checkout
#   backend/evals/retrieval/run.sh --ref origin/main   # another commit, for a baseline
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
backend="$(cd "$here/../.." && pwd)"
ref=""
status=0
if [ "${1:-}" = "--ref" ]; then ref="$2"; fi

name="sra-retrieval-eval-$$"
port="${EVAL_DB_PORT:-55439}"
url="postgresql://postgres:postgres@127.0.0.1:$port/eval"
work="$(mktemp -d)"
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT

src="$backend/src"
if [ -n "$ref" ]; then
    mkdir -p "$work/tree"
    git -C "$backend/.." archive "$ref" backend | tar -x -C "$work/tree"
    ln -s "$backend/node_modules" "$work/tree/backend/node_modules"
    ln -s "$backend/src/generated" "$work/tree/backend/src/generated"
    src="$work/tree/backend/src"
fi

for mode in platform_hybrid lexical_only; do
    docker rm -f "$name" >/dev/null 2>&1 || true
    docker run -d --name "$name" -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=eval -p "127.0.0.1:$port:5432" pgvector/pgvector:pg17 >/dev/null
    for _ in $(seq 1 60); do docker exec "$name" pg_isready -h 127.0.0.1 -U postgres -d eval >/dev/null 2>&1 && break; sleep 1; done
    (cd "$backend" && DATABASE_URL="$url" DIRECT_URL="$url" npx prisma migrate deploy >/dev/null)
    # Run from an empty directory so that no .env is picked up by any module.
    (cd "$work" && env EVAL_DATABASE_URL="$url" EVAL_MODE="$mode" SRA_SRC="$src" EVAL_ENV_FILE="$backend/.env" \
        EVAL_OUT="${EVAL_OUT_DIR:+$EVAL_OUT_DIR/$mode.json}" EVAL_GATE="${ref:+off}" node "$here/run.js") || status=1
done
exit "$status"
