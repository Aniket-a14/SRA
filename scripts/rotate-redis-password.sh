#!/usr/bin/env bash
# Rotate the Redis password the backend uses, then re-initialise Terraform.
#
#   scripts/rotate-redis-password.sh              ask for the new REDIS_URL, apply both steps
#   scripts/rotate-redis-password.sh --dry-run    show what would happen, change nothing
#   scripts/rotate-redis-password.sh --skip-terraform
#   scripts/rotate-redis-password.sh --skip-vercel
#
# YOU choose the password. This script never generates one and never prints it.
#
# Order matters. Change the password on the Redis server first (or set it there at the same time),
# then run this. Between the two steps the backend keeps using the old value until it redeploys,
# so rate limits and sessions fall back to memory for a short while, they do not break.
#
# What it does:
#   1. Reads the full new REDIS_URL (redis://user:password@host:port or rediss://...) from the
#      REDIS_URL_NEW environment variable, or asks for it with hidden input.
#   2. Sets REDIS_URL on the Vercel project "sra-backend" (Production, Preview, Development),
#      stored as a secret, overwriting the old value. Only the backend reads REDIS_URL.
#   3. Runs `terraform init -reconfigure` in terraform/, using DIRECT_URL from backend/.env
#      (Supabase, port 5432) as the state connection. Terraform does not manage Redis; this is
#      the re-init you asked for alongside the rotation.
#   4. Prints the command that redeploys the backend so it picks the new value up.
#
# Needs: vercel CLI logged in, terraform on PATH, backend/.env with DIRECT_URL.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="${VERCEL_BACKEND_PROJECT:-sra-backend}"
DRY=0 SKIP_TF=0 SKIP_VERCEL=0

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY=1 ;;
    --skip-terraform) SKIP_TF=1 ;;
    --skip-vercel) SKIP_VERCEL=1 ;;
    -h|--help) sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
die() { printf 'STOP: %s\n' "$*" >&2; exit 1; }

# --- 1. the new value --------------------------------------------------------------------------
new_url=""
if [ "$SKIP_VERCEL" -eq 0 ]; then
  new_url="${REDIS_URL_NEW:-}"
  if [ -z "$new_url" ]; then
    [ -t 0 ] || die "no terminal for the hidden prompt. Set REDIS_URL_NEW in the environment instead."
    printf 'New REDIS_URL (input hidden): '
    IFS= read -r -s new_url
    printf '\n'
  fi
  case "$new_url" in
    redis://*:*@*|rediss://*:*@*) ;;
    *) die "that does not look like redis://user:password@host:port or rediss://..." ;;
  esac
  # Anything after the scheme and before the first @ is user:password; it must not be empty.
  creds="${new_url#*://}"; creds="${creds%%@*}"
  [ "${creds#*:}" != "" ] || die "the URL has an empty password."
  unset creds
fi

# --- 2. Vercel ---------------------------------------------------------------------------------
if [ "$SKIP_VERCEL" -eq 0 ]; then
  command -v vercel >/dev/null || die "vercel CLI not found."
  say "Vercel: setting REDIS_URL on $PROJECT (production, preview, development) as a secret"
  if [ "$DRY" -eq 1 ]; then
    say "  dry run, nothing changed"
  else
    # The value goes in on stdin, so it never appears in the process list or the terminal.
    printf '%s' "$new_url" | vercel env add REDIS_URL \
      --project "$PROJECT" --environment production,preview,development \
      --sensitive --force --yes >/dev/null \
      || die "vercel env add failed. The old REDIS_URL is unchanged."
    say "  done"
  fi
fi
unset new_url

# --- 3. Terraform ------------------------------------------------------------------------------
if [ "$SKIP_TF" -eq 0 ]; then
  command -v terraform >/dev/null || die "terraform not found."
  env_file="$ROOT/backend/.env"
  [ -f "$env_file" ] || die "backend/.env not found, needed for DIRECT_URL."
  direct_url="$(grep -E '^DIRECT_URL=' "$env_file" | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'\$//")"
  [ -n "$direct_url" ] || die "DIRECT_URL is empty in backend/.env."
  case "$direct_url" in
    *:6543/*) die "DIRECT_URL uses port 6543 (transaction pooler). Terraform needs 5432 for its locks." ;;
  esac
  say "Terraform: init -reconfigure in terraform/ (state in Supabase, schema terraform_remote_state)"
  if [ "$DRY" -eq 1 ]; then
    say "  dry run, nothing changed"
  else
    (cd "$ROOT/terraform" && terraform init -reconfigure -input=false -backend-config="conn_str=$direct_url") \
      || die "terraform init failed."
  fi
  unset direct_url
fi

# --- 4. what is left to do by hand -------------------------------------------------------------
say ""
say "Next: redeploy the backend so it reads the new value (a deploy that is already running keeps the old one):"
say "  vercel redeploy https://sra-backend-six.vercel.app --environment production"
say "Then check: curl -s https://sra-backend-six.vercel.app/health/live"
