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
#        - otherwise, if the structure equals prisma/schema.prisma (0 differences) and no history
#          entry is unfinished, it records the baseline: ONE row in _prisma_migrations, nothing
#          else changed; if not, it writes nothing and says why. Either way the build goes on.
#   3. Once the baseline is recorded, pending migrations are applied before the build. If they
#      can't be (an unfinished entry, or a failure), the build stops and the current version
#      stays live. A release with nothing pending never stops here.
#   4. Prints counts again, and whether the structure matches prisma/schema.prisma.
# Migrations must only ADD, so the live version keeps working while they run (the pull-request
# check enforces that). Prisma holds a database lock while it migrates; a second build waits.
set -euo pipefail

BASELINE=20261231000000_baseline

if [ "${VERCEL_ENV:-}" != "production" ] || [ -z "${DIRECT_URL:-}" ]; then
  if [ -z "${DIRECT_URL:-}" ]; then reason="DIRECT_URL is not set"; else reason="not production (${VERCEL_ENV:-unset})"; fi
  echo "[migrate] skipped: $reason"
  exec pnpm build
fi

prisma() { DATABASE_URL="$DIRECT_URL" pnpm exec prisma "$@"; }
field() { node -e 'const j=JSON.parse(process.argv[1]); const v=process.argv[2].split(".").reduce((o,k)=>o[k], j); console.log(Array.isArray(v) ? v.join(" ") : v)' "$1" "$2"; }
structure_matches() { prisma migrate diff --from-url "$DIRECT_URL" --to-schema-datamodel prisma/schema.prisma --exit-code > /dev/null 2>&1; }

pnpm exec prisma generate > /dev/null
before=$(node scripts/migration-counts.mjs)
echo "[migrate] before: $before"
unfinished=$(field "$before" history.unfinished)
pending=$(field "$before" pending)
others=$(echo "$pending" | tr ' ' '\n' | grep -v "^$BASELINE\$" | grep -c . || true)

if [ "$(field "$before" history.baselineRecorded)" = "false" ]; then
  if [ "$others" -gt 0 ]; then
    echo "[migrate] STOP: the history does not record the baseline yet, and this release carries other migrations ($others)."
    echo "[migrate] The baseline must go out in a release of its own first. Nothing was written; the current version stays live."
    exit 1
  fi
  if [ "$unfinished" -gt 0 ]; then
    echo "[migrate] skipped: the history has an unfinished entry; baseline not recorded, nothing written. (Ask the main session.)"
  elif structure_matches; then
    echo "[migrate] structure equals prisma/schema.prisma (0 differences): recording the baseline in the history (one row)"
    # P3008 = another build recorded it a moment ago (tested: still exactly one row). That is fine.
    if ! prisma migrate resolve --applied "$BASELINE" > /tmp/resolve.log 2>&1; then
      if grep -q P3008 /tmp/resolve.log; then echo "[migrate] another build recorded the baseline already"; else cat /tmp/resolve.log; echo "[migrate] STOP: recording the baseline failed; the current version stays live."; exit 1; fi
    else
      cat /tmp/resolve.log
    fi
  else
    echo "[migrate] skipped: the structure differs from prisma/schema.prisma; baseline not recorded, nothing written. (Ask the main session.)"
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
    if prisma migrate deploy 2>&1 | tee /tmp/migrate.log; then break; fi
    if grep -q P1002 /tmp/migrate.log && [ "$attempt" -lt 3 ]; then
      echo "[migrate] another build is migrating; waiting 30 s (try $attempt of 3)"; sleep 30; continue
    fi
    echo "[migrate] STOP: a migration failed; the current version stays live."
    echo "[migrate] Look at the structure first: if the change is there, 'prisma migrate resolve --applied <name>', if not, '--rolled-back <name>'."
    exit 1
  done
else
  echo "[migrate] nothing to apply"
fi

echo "[migrate] after: $(node scripts/migration-counts.mjs)"
if structure_matches; then echo "[migrate] structure matches prisma/schema.prisma: yes"; else echo "[migrate] structure matches prisma/schema.prisma: NO"; fi

pnpm build
