#!/usr/bin/env bash
# Checks on prisma/migrations, run by the pull-request check.
#
#   bash scripts/check-migrations.sh replay    Applies every migration to an EMPTY database
#                                              (DATABASE_URL) and fails if the result differs
#                                              from prisma/schema.prisma.
#   bash scripts/check-migrations.sh additive  Fails if a migration changed by this pull request
#                                              does more than add (see check-migrations-additive.mjs).
#
# PRISMA can point at another prisma binary (default: the project's own).
set -euo pipefail

PRISMA=${PRISMA:-"pnpm exec prisma"}
SCHEMA=prisma/schema.prisma

case "${1:-}" in
  replay)
    : "${DATABASE_URL:?DATABASE_URL must point at an empty PostgreSQL database}"
    echo "[migrations] applying every migration to an empty database"
    $PRISMA migrate deploy --schema "$SCHEMA"
    echo "[migrations] comparing the result with $SCHEMA"
    set +e
    $PRISMA migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel "$SCHEMA" --script --exit-code > /tmp/migrations-diff.sql
    code=$?
    set -e
    if [ "$code" -eq 0 ]; then
      echo "[migrations] ok: the migrations give exactly the schema"
    elif [ "$code" -eq 2 ]; then
      echo "::error::The migrations do not give prisma/schema.prisma. A schema change needs its migration in prisma/migrations. Missing SQL:"
      cat /tmp/migrations-diff.sql
      exit 1
    else
      echo "::error::prisma migrate diff failed (exit $code)"
      cat /tmp/migrations-diff.sql
      exit "$code"
    fi
    ;;
  additive)
    node scripts/check-migrations-additive.mjs
    ;;
  *)
    echo "usage: $0 replay|additive" >&2
    exit 64
    ;;
esac
