#!/usr/bin/env bash
# Tests for scripts/vercel-build.sh against a throwaway PostgreSQL (the pull-request check's service).
# Needs: psql, the project's prisma (pnpm exec prisma), and ADMIN_URL, a superuser address such as
#   postgresql://postgres:postgres@localhost:5432/postgres
# It creates and drops its own databases and one test role, and puts back the files it changes.
# Run from the repository root:  ADMIN_URL=... bash tests/migrations/build-step.sh
set -uo pipefail

: "${ADMIN_URL:?ADMIN_URL must point at a throwaway PostgreSQL as a superuser}"
BASE=${ADMIN_URL%/*}                       # postgresql://user:pass@host:port
HOSTPORT=${BASE##*@}                       # host:port
BASELINE=prisma/migrations/20261231000000_baseline/migration.sql
EXTRA=prisma/migrations/20991231000000_ci_test_extra
FAILING=prisma/migrations/20991231000001_ci_test_failing_update
VALUE=20270101000000_made_up_table_value   # a value in a table, shaped like a migration's name
ROLE=ci_build_step_role; ROLEPW=ci-right-pass-42
FAILS=0

psqlq() { psql "$ADMIN_URL" -q -v ON_ERROR_STOP=1 "$@"; }
pass() { echo "  ok   $1"; }
fail() { echo "  FAIL $1"; FAILS=$((FAILS+1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

HISTORY_DDL='CREATE TABLE "_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ, "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0);'
row() { echo "INSERT INTO \"_prisma_migrations\" (id, checksum, finished_at, migration_name, applied_steps_count) VALUES (md5(random()::text), 'x', $2, '$1', 1);"; }

# A database shaped like production: the baseline's structure, a made-up row, and (optionally) a history table.
make_db() {
  local db=$1 history=${2:-yes}
  psqlq -c "DROP DATABASE IF EXISTS $db;" -c "CREATE DATABASE $db;"
  psql "$BASE/$db" -q -v ON_ERROR_STOP=1 -f "$BASELINE" > /dev/null
  psql "$BASE/$db" -q -c "INSERT INTO organizations (id, title, updatedby, \"createdBy\", published) VALUES ('ci-org-1', 'Made-up org', 'ci', 'ci', false);" -c "ANALYZE organizations;"
  [ "$history" = yes ] && psql "$BASE/$db" -q -c "$HISTORY_DDL"
  psqlq -c "GRANT ALL ON DATABASE $db TO $ROLE;" > /dev/null
  return 0
}
hist() { psql "$BASE/$1" -tAc "SELECT count(*) FROM \"_prisma_migrations\"" 2>/dev/null || echo none; }
build() { # build <log> <direct_url or empty>
  local log=$1 url=$2
  if [ -n "$url" ]; then VERCEL_ENV=production DIRECT_URL="$url" VERCEL_BUILD_MIGRATE_ONLY=1 bash scripts/vercel-build.sh > "$log" 2>&1
  else env -u DIRECT_URL VERCEL_ENV=production VERCEL_BUILD_MIGRATE_ONLY=1 bash scripts/vercel-build.sh > "$log" 2>&1; fi
}
fp() { grep -oE '"countsFingerprint":"[0-9a-f]+"' "$1" | sed -n "$2p"; }

cp prisma/schema.prisma /tmp/schema.prisma.bak
restore() { cp /tmp/schema.prisma.bak prisma/schema.prisma; rm -rf "$EXTRA" "$FAILING"; }
trap restore EXIT
add_extra() {
  mkdir -p "$EXTRA"
  printf "SET lock_timeout = '5s';\nALTER TABLE \"courses\" ADD COLUMN \"ciTestColumn\" TEXT;\n" > "$EXTRA/migration.sql"
  node -e 'const f=require("fs"),p="prisma/schema.prisma",s=f.readFileSync(p,"utf8"),k="model courses {";f.writeFileSync(p,s.replace(k,k+"\n  ciTestColumn String?"))'
}

psqlq -c "DROP ROLE IF EXISTS $ROLE;" -c "CREATE ROLE $ROLE LOGIN SUPERUSER PASSWORD '$ROLEPW';"
L=$(mktemp -d)

echo "[build-step] 1. no DIRECT_URL"
build $L/1 ""; c=$?
check "skipped and built as before" "[ $c -eq 0 ] && grep -q 'skipped: DIRECT_URL is not set' $L/1"

echo "[build-step] 2. first release with DIRECT_URL, history has an old entry"
make_db ci_b; psql "$BASE/ci_b" -qc "$(row 0_baseline 'now()')"
build $L/2 "$BASE/ci_b"; c=$?
check "one row written" "[ $c -eq 0 ] && [ \"\$(hist ci_b)\" = 2 ] && grep -q 'recording the baseline' $L/2"
check "customer counts unchanged" "[ -n \"\$(fp $L/2 1)\" ] && [ \"\$(fp $L/2 1)\" = \"\$(fp $L/2 2)\" ]"
build $L/2b "$BASE/ci_b"; c=$?
check "next build writes nothing" "[ $c -eq 0 ] && [ \"\$(hist ci_b)\" = 2 ] && grep -q 'nothing to apply' $L/2b"

echo "[build-step] 3. an unfinished history entry"
make_db ci_d; psql "$BASE/ci_d" -qc "$(row 0_baseline 'now()')" -c "$(row 20260411144026_add_performance_indexes 'NULL')"
build $L/3 "$BASE/ci_d"; c=$?
check "skipped, nothing written, build goes on" "[ $c -eq 0 ] && [ \"\$(hist ci_d)\" = 2 ] && grep -q 'unfinished entry' $L/3"

echo "[build-step] 4. structure differs"
make_db ci_s; psql "$BASE/ci_s" -qc 'ALTER TABLE "courses" DROP COLUMN "title";'
build $L/4 "$BASE/ci_s"; c=$?
check "skipped, nothing written, build goes on" "[ $c -eq 0 ] && [ \"\$(hist ci_s)\" = 0 ] && grep -q 'structure differs' $L/4"

echo "[build-step] 5. no history table at all"
make_db ci_n no
build $L/5 "$BASE/ci_n"; c=$?
check "skipped, no table created" "[ $c -eq 0 ] && [ \"\$(hist ci_n)\" = none ] && grep -q 'no migration history table' $L/5"

echo "[build-step] 6. two builds record the baseline at the same moment"
make_db ci_c
( build $L/6a "$BASE/ci_c"; echo $? > $L/6a.code ) & ( build $L/6b "$BASE/ci_c"; echo $? > $L/6b.code ) & wait
check "both succeed, exactly one row" "[ \"\$(cat $L/6a.code)\" = 0 ] && [ \"\$(cat $L/6b.code)\" = 0 ] && [ \"\$(hist ci_c)\" = 1 ]"

echo "[build-step] 7. wrong password: nothing about the database in the log"
build $L/7 "postgresql://$ROLE:wrong-pass-99@$HOSTPORT/ci_b"; c=$?
check "skipped, build goes on" "[ $c -eq 0 ] && grep -q 'could not read the database' $L/7"

echo "[build-step] 8. unreachable host: nothing about the database in the log"
build $L/8 "postgresql://$ROLE:$ROLEPW@unreachable-db.invalid:6543/ci_secret_db"; c=$?
check "skipped, build goes on" "[ $c -eq 0 ] && grep -q 'could not read the database' $L/8"

echo "[build-step] 9. a release with another migration before the baseline is recorded"
make_db ci_e; add_extra
build $L/9 "$BASE/ci_e"; c=$?
check "stops, nothing written" "[ $c -eq 1 ] && [ \"\$(hist ci_e)\" = 0 ] && grep -q 'baseline must go out in a release of its own' $L/9"

echo "[build-step] 10. a later release applies its migration"
build $L/10 "$BASE/ci_b"; c=$?
check "applied, structure matches" "[ $c -eq 0 ] && [ \"\$(hist ci_b)\" = 3 ] && grep -q 'structure matches prisma/schema.prisma: yes' $L/10"

echo "[build-step] 11. a later release while an entry is unfinished"
psql "$BASE/ci_d" -qc "$(row 20261231000000_baseline 'now()')"
build $L/11 "$BASE/ci_d"; c=$?
check "stops, current version stays" "[ $c -eq 1 ] && grep -q 'recorded as unfinished' $L/11"
restore

echo "[build-step] 12. a failing migration whose error quotes a value from a table"
# The value looks like a migration's name; Prisma's error repeats it. Only real folder names may be printed.
make_db ci_u; make_db ci_v
for db in ci_u ci_v; do
  psql "$BASE/$db" -qc "$(row 20261231000000_baseline 'now()')" -c "UPDATE organizations SET title = '$VALUE';"
done
mkdir -p "$FAILING"
printf "SET lock_timeout = '5s';\nUPDATE \"organizations\" SET \"title\" = (\"title\"::int)::text;\n" > "$FAILING/migration.sql"
build $L/12 "$BASE/ci_u"; c=$?
check "stops, names the failing folder, not the value" "[ $c -eq 1 ] && grep -q 'P3018' $L/12 && grep -q '20991231000001_ci_test_failing_update' $L/12 && ! grep -q 'made_up_table_value' $L/12"
# Control: Prisma's own output does quote the value
DATABASE_URL="$BASE/ci_v" pnpm exec prisma migrate deploy > $L/control-value.raw 2>&1 || true
check "control: unfiltered Prisma output quotes the value" "grep -q 'made_up_table_value' $L/control-value.raw"
restore

echo "[build-step] 13. no log line names the database's host, port, database, role or password, or quotes a table's value"
DBNAMES="ci_b|ci_d|ci_s|ci_n|ci_c|ci_e|ci_u|ci_v|ci_secret_db"
HOST=${HOSTPORT%:*}; PORT=${HOSTPORT##*:}
LEAK="$HOST|\b$PORT\b|unreachable-db|6543|$ROLE|$ROLEPW|wrong-pass|$DBNAMES|Datasource|postgresql://|made_up_table_value"
LOGS=$(find "$L" -type f ! -name '*.code' ! -name '*.raw' | sort)
echo "  scanning $(echo "$LOGS" | wc -l) build logs"
if grep -nE "$LEAK" $LOGS; then fail "a build log names the database (lines above)"; else pass "none found in any build log"; fi
# Control: the same search does catch Prisma's own output when it is not filtered
DATABASE_URL="postgresql://$ROLE:wrong-pass-99@$HOSTPORT/ci_b" pnpm exec prisma migrate status > $L/control.raw 2>&1 || true
check "control: the search catches unfiltered Prisma output" "grep -qE \"$LEAK\" $L/control.raw"

for db in ci_b ci_d ci_s ci_n ci_c ci_e ci_u ci_v; do psqlq -c "DROP DATABASE IF EXISTS $db;" > /dev/null; done
psqlq -c "DROP ROLE IF EXISTS $ROLE;"
rm -rf "$L"
if [ "$FAILS" -gt 0 ]; then echo "[build-step] $FAILS failed"; exit 1; fi
echo "[build-step] all passed"
