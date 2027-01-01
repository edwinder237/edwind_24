#!/bin/bash
# The check of the API routes: bash scripts/lint-api-routes.sh
# What it looks at is in lint-api-routes.mjs.
set -euo pipefail
cd "$(dirname "$0")/.."
exec node scripts/lint-api-routes.mjs
