#!/usr/bin/env bash
# The host's production build, with pending migrations applied first (option A of M0.4).
#
# Not in use yet. It takes effect only when the host's Build Command is changed from
# "pnpm build" to "bash scripts/vercel-build.sh" (ops, on the owner's word).
#
# Switched off until the direct database address exists: without DIRECT_URL, or outside
# production, it skips the migration step and builds exactly as today ("pnpm build").
#
# Migrations run while the current version is still live, so each one must only ADD
# (the pull-request check enforces that). If a migration fails, the build fails and the
# current version stays live. Prisma holds a database lock while it migrates, so two
# builds never apply migrations at the same time.
set -euo pipefail

if [ "${VERCEL_ENV:-}" = "production" ] && [ -n "${DIRECT_URL:-}" ]; then
  echo "[migrate] applying pending migrations before the build"
  # migrate needs the direct (unpooled) address; the app keeps using DATABASE_URL.
  # P1002: another build holds Prisma's lock (it gives up after 10 s). Wait and try again.
  for attempt in 1 2 3; do
    if DATABASE_URL="$DIRECT_URL" pnpm exec prisma migrate deploy 2>&1 | tee /tmp/migrate.log; then break; fi
    if grep -q P1002 /tmp/migrate.log && [ "$attempt" -lt 3 ]; then
      echo "[migrate] another build is migrating; waiting 30 s (try $attempt of 3)"; sleep 30; continue
    fi
    echo "[migrate] failed; the current version stays live. P3009 means an earlier migration did not finish:"
    echo "[migrate] look at the structure first: if the change is there, 'prisma migrate resolve --applied <name>', if not, '--rolled-back <name>'."
    exit 1
  done
else
  if [ -z "${DIRECT_URL:-}" ]; then reason="DIRECT_URL is not set"; else reason="not production (${VERCEL_ENV:-unset})"; fi
  echo "[migrate] skipped: $reason"
fi

pnpm build
