#!/usr/bin/env bash
# The host's build (vercel.json "buildCommand"): database migrations first, then "pnpm build".
#
# Without DIRECT_URL, or outside production, it prints one "[migrate] skipped" line and runs
# "pnpm build" exactly as before.
#
# With DIRECT_URL in production (the direct, unpooled address; the app keeps DATABASE_URL):
#   1. Prints counts: the migration history, this release's pending migrations, tables and row
#      estimates from the statistics. No table's rows are read.
#   2. If the history does not record the baseline yet:
#        - a release that also carries other migrations stops (the current version stays live):
#          the baseline must go out alone first;
#        - otherwise, if the history table exists, no entry is unfinished and the structure equals
#          prisma/schema.prisma (0 differences), it records the baseline: ONE row in
#          _prisma_migrations, nothing else changed. If not, it writes nothing, says why, and the
#          build goes on. It never creates the history table.
#   3. Once the baseline is recorded, pending migrations are applied before the build. If they
#      can't be (an unfinished entry, or a failure), the build stops and the current version
#      stays live. A release with nothing pending never stops here.
#   4. Prints counts again, and whether the structure matches prisma/schema.prisma.
# The log never shows Prisma's own output, which can name the database's host, port, database or
# role, or quote a value from a table: only "[migrate]" lines, Prisma's P-codes and the names of
# folders that exist in prisma/migrations.
# Migrations must only ADD, so the live version keeps working while they run (the pull-request
# check enforces that). Prisma holds a database lock while it migrates; a second build waits.
#
# VERCEL_BUILD_MIGRATE_ONLY=1 stops after the migration step (used by the pull-request check's tests).
set -euo pipefail

BASELINE=20261231000000_baseline

if [ "${VERCEL_ENV:-}" != "production" ] || [ -z "${DIRECT_URL:-}" ]; then
  if [ -z "${DIRECT_URL:-}" ]; then reason="DIRECT_URL is not set"; else reason="not production (${VERCEL_ENV:-unset})"; fi
  echo "[migrate] skipped: $reason"
  [ "${VERCEL_BUILD_MIGRATE_ONLY:-}" = 1 ] && exit 0
  exec pnpm build
fi

# The migration folders in this release (from the repository). Only these names are ever printed:
# a value in Prisma's output that merely looks like a migration name (quoted from a table by a
# failing statement, say) is never echoed.
LOCAL_MIGRATIONS=$(find prisma/migrations -mindepth 2 -maxdepth 2 -name migration.sql | awk -F/ '{print $3}' | sort)
# Prisma's error codes are P1xxx to P6xxx, numbered from 000: nothing else of that shape is printed.
PCODE='\bP[1-6]0[0-9]{2}\b'

# Runs a command with its output kept out of the log; prints only P-codes and migration names.
CODES=""
quiet() {
  local label=$1; shift
  local out code=0 names n
  out=$(mktemp)
  "$@" > "$out" 2>&1 || code=$?
  CODES=$(grep -oE "$PCODE" "$out" | sort -u | tr '\n' ' ' | sed 's/ $//' || true)
  names=$(for n in $LOCAL_MIGRATIONS; do if grep -qF "$n" "$out"; then echo "$n"; fi; done | tr '\n' ' ' | sed 's/ $//' || true)
  rm -f "$out"
  if [ "$code" -eq 0 ]; then echo "[migrate] $label: ok${names:+ ($names)}"
  else echo "[migrate] $label: failed (exit $code)${CODES:+ $CODES}${names:+ ($names)}"; fi
  return "$code"
}
prisma() { DATABASE_URL="$DIRECT_URL" pnpm exec prisma "$@"; }
field() { node -e 'const j=JSON.parse(process.argv[1]); const v=process.argv[2].split(".").reduce((o,k)=>o?.[k], j); console.log(Array.isArray(v) ? v.join(" ") : (v ?? ""))' "$1" "$2"; }
# Prints: same | differs | failed [P-codes]
structure() {
  local out code=0 codes
  out=$(mktemp)
  prisma migrate diff --from-url "$DIRECT_URL" --to-schema-datamodel prisma/schema.prisma --exit-code > "$out" 2>&1 || code=$?
  codes=$(grep -oE "$PCODE" "$out" | sort -u | tr '\n' ' ' | sed 's/ $//' || true)
  rm -f "$out"
  case "$code" in 0) echo same ;; 2) echo differs ;; *) echo "failed${codes:+ $codes}" ;; esac
}
counts() { node scripts/migration-counts.mjs 2>/dev/null || true; }
finish() { [ "${VERCEL_BUILD_MIGRATE_ONLY:-}" = 1 ] && exit 0; pnpm build; exit $?; }
# Migrations in this release other than the baseline (read from the repository, no database needed).
local_others=$(echo "$LOCAL_MIGRATIONS" | grep -v "^$BASELINE\$" | grep -c . || true)

if ! quiet "prisma generate" pnpm exec prisma generate; then
  echo "[migrate] skipped: could not prepare the database client; nothing written."
  finish
fi
before=$(counts)
if [ -z "$before" ] || [ -n "$(field "$before" error)" ]; then
  err="no answer"; [ -n "$before" ] && err=$(field "$before" error)
  if [ "$local_others" -gt 0 ]; then
    echo "[migrate] STOP: could not read the database ($err), and this release may carry migrations. Nothing written; the current version stays live."
    echo "[migrate] Fix DIRECT_URL, or remove it to release without migrations (only if none is pending)."
    exit 1
  fi
  echo "[migrate] skipped: could not read the database ($err); nothing written."
  finish
fi
echo "[migrate] before: $before"
unfinished=$(field "$before" history.unfinished)
pending=$(field "$before" pending)
others=$(echo "$pending" | tr ' ' '\n' | grep -v "^$BASELINE\$" | grep -c . || true)

if [ "$(field "$before" historyTable)" != "true" ]; then
  if [ "$others" -gt 0 ]; then
    echo "[migrate] STOP: there is no migration history table, and this release carries migrations. Nothing written; the current version stays live. (Ask the main session.)"
    exit 1
  fi
  echo "[migrate] skipped: there is no migration history table; nothing written, no table created. (Ask the main session.)"
  finish
fi

if [ "$(field "$before" history.baselineRecorded)" = "false" ]; then
  if [ "$others" -gt 0 ]; then
    echo "[migrate] STOP: the history does not record the baseline yet, and this release carries other migrations ($others)."
    echo "[migrate] The baseline must go out in a release of its own first. Nothing was written; the current version stays live."
    exit 1
  fi
  if [ "$unfinished" -gt 0 ]; then
    echo "[migrate] skipped: the history has an unfinished entry; baseline not recorded, nothing written. (Ask the main session.)"
  else
    state=$(structure)
    case "$state" in
      same)
        echo "[migrate] structure equals prisma/schema.prisma (0 differences): recording the baseline in the history (one row)"
        # P3008 = another build recorded it a moment ago (tested: still exactly one row). That is fine.
        if ! quiet "record the baseline" prisma migrate resolve --applied "$BASELINE"; then
          if [[ " $CODES " == *" P3008 "* ]]; then echo "[migrate] another build recorded the baseline already"
          else echo "[migrate] STOP: recording the baseline failed; the current version stays live."; exit 1; fi
        fi ;;
      differs) echo "[migrate] skipped: the structure differs from prisma/schema.prisma; baseline not recorded, nothing written. (Ask the main session.)" ;;
      *) echo "[migrate] skipped: the structure comparison itself failed (${state#failed }); baseline not recorded, nothing written. (Ask the main session.)" ;;
    esac
  fi
elif [ -n "$pending" ]; then
  if [ "$unfinished" -gt 0 ]; then
    echo "[migrate] STOP: this release carries migrations ($pending), but an earlier one is recorded as unfinished."
    echo "[migrate] Look at the structure first: if the change is there, 'prisma migrate resolve --applied <name>', if not, '--rolled-back <name>'. The current version stays live."
    exit 1
  fi
  echo "[migrate] applying: $pending"
  # P1002: another build holds Prisma's lock (it gives up after 10 s). Wait and try again.
  for attempt in 1 2 3; do
    if quiet "apply migrations" prisma migrate deploy; then break; fi
    if [[ " $CODES " == *" P1002 "* ]] && [ "$attempt" -lt 3 ]; then
      echo "[migrate] another build is migrating; waiting 30 s (try $attempt of 3)"; sleep 30; continue
    fi
    echo "[migrate] STOP: a migration failed; the current version stays live."
    echo "[migrate] Look at the structure first: if the change is there, 'prisma migrate resolve --applied <name>', if not, '--rolled-back <name>'."
    exit 1
  done
else
  echo "[migrate] nothing to apply"
fi

echo "[migrate] after: $(counts)"
state=$(structure)
case "$state" in
  same) echo "[migrate] structure matches prisma/schema.prisma: yes" ;;
  differs) echo "[migrate] structure matches prisma/schema.prisma: NO" ;;
  *) echo "[migrate] the structure comparison itself failed (${state#failed })" ;;
esac
finish
