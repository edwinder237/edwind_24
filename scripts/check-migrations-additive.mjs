// Fails when a migration changed by this pull request does more than ADD, so that the code
// that is live while a migration runs keeps working.
//
// Allowed without a word:
//   CREATE TABLE
//   CREATE INDEX (also CONCURRENTLY), and CREATE UNIQUE INDEX on a table created in the same file
//   ALTER TABLE ... ADD COLUMN, when the column may be empty or has a DEFAULT
//   ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY, on a table created in the same file
//   CREATE TYPE ... AS ENUM, ALTER TYPE ... ADD VALUE
//   SET lock_timeout / SET statement_timeout
// Also fails: CREATE INDEX CONCURRENTLY sharing its file with anything else (Prisma runs a file
// as one transaction, and a concurrent index cannot run inside one).
// Warns, without failing: a change to an existing table with no "SET lock_timeout" first, and
// a plain CREATE INDEX on an existing table (it blocks writes while it builds).
// Everything else (DROP, RENAME, ALTER COLUMN, UPDATE, DELETE, INSERT, TRUNCATE, DO blocks,
// extensions, a NOT NULL column without a default, a unique index on an existing table...),
// and any change to or removal of an existing migration, needs this line in a migration file
// added by the same pull request, saying who allowed it:
//   -- not-additive: allowed by <who>, <when or why>
//
// What it cannot catch (a reviewer still reads every migration):
//   - It reads SQL with simple patterns, not a parser: a ";" inside a string or a function body
//     splits a statement in the wrong place.
//   - It cannot tell whether a default is right, or whether the live code reads the new thing
//     in a way that breaks.
//   - It cannot judge lock time: a plain CREATE INDEX or a new column on a large, busy table is
//     "allowed" but can block writes while it runs (the lock_timeout and CONCURRENTLY warnings help).
//   - Data changes made outside prisma/migrations (scripts, the provider's console) are unseen.
//   - The "allowed by" line is a promise, not a proof: the review checks it.
//
// Base for the comparison: MIGRATIONS_BASE if set; otherwise the first parent of HEAD when HEAD
// is a pull-request merge commit; otherwise origin/main.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const MARKER = /^--\s*not-additive:\s*allowed by\s+\S.*$/im;

function baseRef() {
  if (process.env.MIGRATIONS_BASE) return process.env.MIGRATIONS_BASE;
  const parents = git('rev-list', '--parents', '-n', '1', 'HEAD').split(' ');
  return parents.length > 2 ? 'HEAD^1' : 'origin/main';
}

const name = (s) => (s || '').replace(/"/g, '').toLowerCase();

export function checkSql(sql, warnings = []) {
  const problems = [];
  const created = new Set();
  const body = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  const statements = body.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const hasLockTimeout = statements.some((st) => /^SET (LOCAL )?lock_timeout\b/i.test(st));
  if (statements.some((st) => /^CREATE (UNIQUE )?INDEX CONCURRENTLY/i.test(st)) && statements.length > 1) {
    problems.push(['CREATE INDEX CONCURRENTLY must be alone in its migration file', statements.find((st) => /CONCURRENTLY/i.test(st))]);
  }
  for (const st of statements) {
    let m;
    if ((m = st.match(/^CREATE TABLE (?:IF NOT EXISTS )?("?[\w.]+"?)/i))) { created.add(name(m[1])); continue; }
    if ((m = st.match(/^CREATE (UNIQUE )?INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?\S+ ON (?:ONLY )?("?[\w.]+"?)/i))) {
      if (m[1] && !created.has(name(m[2]))) problems.push(['a unique index on an existing table can fail on duplicates', st]);
      else if (!created.has(name(m[2])) && !/CONCURRENTLY/i.test(st)) warnings.push(['a plain index on an existing table blocks writes while it builds; consider CONCURRENTLY, alone in its file', st]);
      continue;
    }
    if (/^CREATE TYPE \S+ AS ENUM/i.test(st) || /^ALTER TYPE \S+ ADD VALUE/i.test(st)) continue;
    if (/^SET (LOCAL )?(lock_timeout|statement_timeout)\b/i.test(st)) continue;
    if ((m = st.match(/^ALTER TABLE (?:ONLY )?("?[\w.]+"?) (.*)$/i))) {
      const table = name(m[1]);
      const isNew = created.has(table);
      if (!isNew && !hasLockTimeout) warnings.push(["no \"SET lock_timeout = '5s';\" before changing an existing table: a busy table can stall the site", st]);
      const clauses = m[2].split(/,(?=\s*(?:ADD|DROP|ALTER|RENAME)\b)/i).map((c) => c.trim());
      for (const c of clauses) {
        if (/^ADD CONSTRAINT \S+ FOREIGN KEY/i.test(c)) {
          if (!isNew) problems.push(['a foreign key on an existing table checks and locks its rows', st]);
        } else if (/^ADD (CONSTRAINT|PRIMARY KEY|UNIQUE|CHECK|EXCLUDE|FOREIGN KEY)\b/i.test(c)) {
          if (!isNew) problems.push(['a new constraint on an existing table checks its rows and can fail', st]);
        } else if (/^ADD (COLUMN )?/i.test(c)) {
          if (!isNew && /\bNOT NULL\b/i.test(c) && !/\bDEFAULT\b/i.test(c)) problems.push(['a NOT NULL column without a DEFAULT fails on existing rows', st]);
        } else {
          problems.push(['not an addition', st]);
        }
      }
      continue;
    }
    problems.push(['not an addition', st]);
  }
  return problems;
}

function main() {
  const base = baseRef();
  const lines = git('diff', '--name-status', '--no-renames', base, 'HEAD', '--', 'prisma/migrations').split('\n').filter(Boolean);
  const added = [];
  const history = [];
  for (const line of lines) {
    const [status, file] = line.split('\t');
    if (status === 'A' && file.endsWith('/migration.sql')) added.push(file);
    else history.push(`${status} ${file}`);
  }
  if (!added.length && !history.length) { console.log(`[migrations] no migration changed (compared with ${base})`); return; }

  let failed = false;
  let anyMarker = false;
  for (const file of added) {
    const sql = readFileSync(file, 'utf8');
    const marker = sql.match(MARKER);
    if (marker) anyMarker = true;
    const warnings = [];
    const problems = checkSql(sql, warnings);
    for (const [why, st] of warnings) console.log(`::warning file=${file}::${why}: ${st.slice(0, 120)}`);
    if (!problems.length) { console.log(`[migrations] ok, only adds: ${file}`); continue; }
    if (marker) { console.log(`[migrations] allowed (${marker[0].trim()}): ${file}`); continue; }
    failed = true;
    console.log(`::error file=${file}::This migration does more than add. Add a line "-- not-additive: allowed by <who>, <why>" if it is agreed.`);
    for (const [why, st] of problems) console.log(`  - ${why}: ${st.slice(0, 160)}`);
  }
  if (history.length) {
    if (anyMarker) console.log(`[migrations] existing migrations changed or removed, allowed by the line above:\n  ${history.join('\n  ')}`);
    else {
      failed = true;
      console.log('::error::Existing migrations were changed or removed. Applied migrations must not change. If this is an agreed new baseline, the added migration needs "-- not-additive: allowed by <who>, <why>".');
      console.log(`  ${history.join('\n  ')}`);
    }
  }
  if (failed) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
