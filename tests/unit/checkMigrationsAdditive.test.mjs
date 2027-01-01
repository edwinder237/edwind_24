// Run with: node --test tests/unit/checkMigrationsAdditive.test.mjs
// The pull-request check's "only add" rule for migrations (scripts/check-migrations-additive.mjs).
// No database: it reads SQL text only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkSql, allowedBy } from '../../scripts/check-migrations-additive.mjs';

const passes = (sql) => checkSql(sql).length === 0;
const reason = (sql) => (checkSql(sql)[0] || [''])[0];

test('additions an existing table can take while the live code runs', () => {
  for (const sql of [
    'ALTER TABLE "courses" ADD COLUMN "mayBeSplit" BOOLEAN NOT NULL DEFAULT true,\nADD COLUMN "minimumDuration" INTEGER;',
    'ALTER TABLE "organizations" ADD COLUMN "billingExempt" BOOLEAN NOT NULL DEFAULT false;',
    'ALTER TABLE "courses" ADD COLUMN "note" TEXT;',
    'ALTER TABLE "courses" ADD "level" INTEGER NOT NULL DEFAULT 0;',
    "ALTER TABLE \"courses\" ADD COLUMN \"kind\" TEXT NOT NULL DEFAULT 'plain';",
    'ALTER TABLE "courses" ADD COLUMN "status" "Status" NOT NULL DEFAULT \'ACTIVE\'::"Status";',
    'ALTER TABLE "courses" ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];',
    "ALTER TABLE \"courses\" ADD COLUMN \"data\" JSONB NOT NULL DEFAULT '{}'::jsonb;",
    'ALTER TABLE "courses" ADD COLUMN "score" DOUBLE PRECISION DEFAULT -1.5 NOT NULL;',
    "ALTER TABLE \"courses\" ADD COLUMN \"at\" TIMESTAMP(3) DEFAULT '2027-01-01 00:00:00'::timestamp without time zone;",
    'CREATE INDEX "courses_title_idx" ON "courses"("title");',
    'CREATE INDEX CONCURRENTLY "courses_title_idx" ON "courses"("title");',
    "SET lock_timeout = '5s';\nALTER TABLE \"courses\" ADD COLUMN \"note\" TEXT;",
    'CREATE TYPE "Level" AS ENUM (\'LOW\', \'HIGH\');',
    'ALTER TYPE "Level" ADD VALUE \'MID\';',
  ]) assert.ok(passes(sql), sql);
});

test('a new table may carry its own keys, unique indexes and foreign keys', () => {
  assert.ok(passes(`CREATE TABLE "x" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "x_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "x_org_key" ON "x"("orgId");
ALTER TABLE "x" ADD CONSTRAINT "x_org_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id");`));
});

test('a constraint inside an added column is refused, one case each', () => {
  assert.match(reason('ALTER TABLE "courses" ADD COLUMN "code" TEXT PRIMARY KEY;'), /PRIMARY KEY inside an added column/);
  assert.match(reason('ALTER TABLE "courses" ADD COLUMN "code" TEXT UNIQUE;'), /UNIQUE inside an added column/);
  assert.match(reason('ALTER TABLE "courses" ADD COLUMN "ownerId" TEXT REFERENCES "users"("id");'), /REFERENCES inside an added column/);
  assert.match(reason('ALTER TABLE "courses" ADD COLUMN "hours" INTEGER CHECK ("hours" > 0);'), /CHECK inside an added column/);
  assert.match(reason('ALTER TABLE "courses" ADD COLUMN "slug" TEXT GENERATED ALWAYS AS (lower("title")) STORED;'), /GENERATED inside an added column/);
});

test('a default that is not a plain value is refused', () => {
  for (const sql of [
    'ALTER TABLE "courses" ADD "seenAt" TIMESTAMP(3) NOT NULL DEFAULT now();',
    'ALTER TABLE "courses" ADD COLUMN "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;',
    'ALTER TABLE "courses" ADD COLUMN "ref" TEXT NOT NULL DEFAULT gen_random_uuid();',
    'ALTER TABLE "courses" ADD COLUMN "n" INTEGER DEFAULT (1 + 1);',
    // A plain value at the start is not enough: the whole default must be one value
    "ALTER TABLE \"courses\" ADD COLUMN \"code\" TEXT DEFAULT 'a' || now();",
    "ALTER TABLE \"courses\" ADD COLUMN \"code\" TEXT NOT NULL DEFAULT 'a'::text || now()::text;",
    'ALTER TABLE "courses" ADD COLUMN "n" INTEGER NOT NULL DEFAULT 1 + floor(random() * 10)::int;',
  ]) assert.match(reason(sql), /DEFAULT computed by a function or expression/, sql);
});

test('a SERIAL column on an existing table is refused, one case each', () => {
  for (const type of ['SERIAL', 'BIGSERIAL', 'SMALLSERIAL', 'serial4', 'serial8', 'serial2']) {
    const sql = `ALTER TABLE "courses" ADD COLUMN "seq" ${type};`;
    assert.match(reason(sql), /column fills every existing row from a sequence/, sql);
  }
  // A new table may still have one
  assert.ok(passes('CREATE TABLE "y" ("id" SERIAL NOT NULL, CONSTRAINT "y_pkey" PRIMARY KEY ("id"));'));
});

test('changes that are not additions are refused', () => {
  const cases = {
    'ALTER TABLE "courses" ADD COLUMN "level" INTEGER NOT NULL;': /NOT NULL column without a DEFAULT/,
    'ALTER TABLE "courses" DROP COLUMN "title";': /not an addition/,
    'ALTER TABLE "courses" RENAME COLUMN "title" TO "name";': /not an addition/,
    'ALTER TABLE "courses" ALTER COLUMN "title" TYPE VARCHAR(50);': /not an addition/,
    'ALTER TABLE "courses" ALTER COLUMN "title" SET NOT NULL;': /not an addition/,
    'UPDATE "courses" SET "published" = true;': /not an addition/,
    'DROP TABLE "courses";': /not an addition/,
    'CREATE UNIQUE INDEX "users_email_key" ON "users"("email");': /unique index on an existing table/,
    'ALTER TABLE "courses" ADD CONSTRAINT "c_fk" FOREIGN KEY ("createdBy") REFERENCES "users"("id");': /foreign key on an existing table/,
    'ALTER TABLE "courses" ADD PRIMARY KEY ("id");': /new constraint on an existing table/,
    'ALTER TABLE "courses" ADD CONSTRAINT "c_chk" CHECK ("id" <> \'\');': /new constraint on an existing table/,
  };
  for (const [sql, expected] of Object.entries(cases)) assert.match(reason(sql), expected, sql);
});

test('a concurrent index must be alone in its file, because Prisma runs a file as one transaction', () => {
  assert.match(reason("SET lock_timeout = '5s';\nCREATE INDEX CONCURRENTLY \"i\" ON \"courses\"(\"title\");"), /must be alone/);
});

test('warnings: no lock_timeout before changing an existing table, and a plain index on one', () => {
  const warnings = [];
  checkSql('ALTER TABLE "courses" ADD COLUMN "x" TEXT;\nCREATE INDEX "j" ON "courses"("x");', warnings);
  assert.equal(warnings.length, 2);
  const none = [];
  checkSql("SET lock_timeout = '5s';\nALTER TABLE \"courses\" ADD COLUMN \"x\" TEXT;", none);
  assert.equal(none.length, 0);
});

test('an "allowed by" line counts only for the migration folder it names', () => {
  const sql = '-- not-additive: allowed by Marc for 20270102000000_drop_title, titles moved\nALTER TABLE "courses" DROP COLUMN "title";';
  assert.ok(allowedBy(sql, '20270102000000_drop_title'));
  assert.equal(allowedBy(sql, '20270301000000_copied_file'), null, 'a copied file does not carry the permission');
  assert.equal(allowedBy('-- not-additive: allowed by Marc, no folder named\nDROP TABLE "x";', '20270102000000_drop_title'), null);
});

test('the baseline only creates, and its "allowed by" line names its own folder', () => {
  const folder = '20261231000000_baseline';
  const sql = readFileSync(new URL(`../../prisma/migrations/${folder}/migration.sql`, import.meta.url), 'utf8');
  assert.deepEqual(checkSql(sql), []);
  assert.ok(allowedBy(sql, folder));
});
