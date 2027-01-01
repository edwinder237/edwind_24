// Fails when a migration changed by this pull request does more than ADD, so that the code
// that is live while a migration runs keeps working.
//
// Allowed without a word:
//   CREATE TABLE
//   CREATE INDEX (also CONCURRENTLY), and CREATE UNIQUE INDEX on a table created in the same file
//   ALTER TABLE ... ADD [COLUMN] on an existing table, when the column may be empty or its whole
//     DEFAULT is one plain value (a number, a quoted text, TRUE/FALSE, NULL, an empty ARRAY[], with
//     a cast) and it carries no constraint of its own
//   ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY, on a table created in the same file
//   CREATE TYPE ... AS ENUM, ALTER TYPE ... ADD VALUE
//   SET lock_timeout / SET statement_timeout
// Refused on an existing table: a column with PRIMARY KEY, UNIQUE, REFERENCES, CHECK or GENERATED
// in it (each checks or rewrites the table's rows), a SERIAL, BIGSERIAL or SMALLSERIAL column (it
// fills every row from a sequence, rewriting the table), a DEFAULT computed by a function or an
// expression such as now() or 'a' || now() (it can rewrite the whole table), NOT NULL without a
// DEFAULT, and any ADD CONSTRAINT / PRIMARY KEY / UNIQUE / CHECK.
// Also fails: CREATE INDEX CONCURRENTLY sharing its file with anything else (Prisma runs a file
// as one transaction, and a concurrent index cannot run inside one).
// Warns, without failing: a change to an existing table with no "SET lock_timeout" first, and
// a plain CREATE INDEX on an existing table (it blocks writes while it builds).
// Everything else (DROP, RENAME, ALTER COLUMN, UPDATE, DELETE, INSERT, TRUNCATE, DO blocks,
// extensions...), and any change to or removal of an existing migration, needs this line in a
// migration file added by the same pull request, naming THAT migration's folder, so a copied file
// does not carry the permission with it:
//   -- not-additive: allowed by <who> for <folder name>, <why>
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
// Base for the comparison: the first argument if given (node scripts/check-migrations-additive.mjs
// origin/main); otherwise the first parent of HEAD when HEAD is a pull-request merge commit;
// otherwise origin/main.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const MARKER = /^--\s*not-additive:\s*allowed by\s+\S.*$/gim;
const name = (s) => (s || '').replace(/"/g, '').toLowerCase();

// A plain DEFAULT: the WHOLE default is one literal, optionally cast. Anything else (a function, an
// expression, a literal with more after it such as 'a' || now()) is refused.
const LITERAL = String.raw`(?:NULL|TRUE|FALSE|-?\d+(?:\.\d+)?|'(?:[^']|'')*'|ARRAY\[\])`;
const CAST = String.raw`(?:\s*::\s*(?:"[^"]+"|[\w ]+?)(?:\[\])?)?`;
const PLAIN_DEFAULT = new RegExp(String.raw`^${LITERAL}${CAST}$`, 'i');
// The default's expression: from DEFAULT to the next column constraint, or to the end of the clause.
const DEFAULT_EXPR = /\bDEFAULT\s+(.+?)\s*(?=\b(?:NOT\s+NULL|NULL|CONSTRAINT|CHECK|UNIQUE|PRIMARY\s+KEY|REFERENCES|GENERATED|COLLATE)\b|$)/i;
const SERIAL = /\b(?:SMALL|BIG)?SERIAL[248]?\b/i;

// The "allowed by" line for this migration: it must name the migration's own folder.
export function allowedBy(sql, folder) {
  const lines = sql.match(MARKER) || [];
  return lines.find((l) => folder && l.includes(folder)) || null;
}

function checkAddColumn(clause, st, problems) {
  const inColumn = clause.match(/\b(PRIMARY KEY|UNIQUE|REFERENCES|CHECK|GENERATED)\b/i);
  if (inColumn) problems.push([`a ${inColumn[1].toUpperCase()} inside an added column checks or rewrites the table's rows`, st]);
  const serial = clause.match(SERIAL);
  if (serial) problems.push([`a ${serial[0].toUpperCase()} column fills every existing row from a sequence, rewriting the table`, st]);
  if (/\bDEFAULT\b/i.test(clause)) {
    const expr = clause.match(DEFAULT_EXPR);
    if (!expr || !PLAIN_DEFAULT.test(expr[1])) problems.push(['a DEFAULT computed by a function or expression can rewrite the whole table', st]);
  }
  if (/\bNOT NULL\b/i.test(clause) && !/\bDEFAULT\b/i.test(clause)) problems.push(['a NOT NULL column without a DEFAULT fails on existing rows', st]);
}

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
    if ((m = st.match(/^ALTER TABLE (?:ONLY )?(?:IF EXISTS )?("?[\w.]+"?) (.*)$/i))) {
      const isNew = created.has(name(m[1]));
      if (!isNew && !hasLockTimeout) warnings.push(["no \"SET lock_timeout = '5s';\" before changing an existing table: a busy table can stall the site", st]);
      const clauses = m[2].split(/,(?=\s*(?:ADD|DROP|ALTER|RENAME)\b)/i).map((c) => c.trim());
      for (const c of clauses) {
        if (/^ADD CONSTRAINT \S+ FOREIGN KEY/i.test(c)) {
          if (!isNew) problems.push(['a foreign key on an existing table checks and locks its rows', st]);
        } else if (/^ADD (CONSTRAINT|PRIMARY KEY|UNIQUE|CHECK|EXCLUDE|FOREIGN KEY)\b/i.test(c)) {
          if (!isNew) problems.push(['a new constraint on an existing table checks its rows and can fail', st]);
        } else if (/^ADD\b/i.test(c)) {
          if (!isNew) checkAddColumn(c, st, problems);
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
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const base = process.argv[2]
    || (git('rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length > 2 ? 'HEAD^1' : 'origin/main');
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
  let anyAllowed = false;
  for (const file of added) {
    const folder = file.split('/').slice(-2)[0];
    const sql = readFileSync(file, 'utf8');
    const allowed = allowedBy(sql, folder);
    if (allowed) anyAllowed = true;
    else if ((sql.match(MARKER) || []).length) console.log(`::warning file=${file}::An "allowed by" line is present but does not name this migration (${folder}); it does not count.`);
    const warnings = [];
    const problems = checkSql(sql, warnings);
    for (const [why, st] of warnings) console.log(`::warning file=${file}::${why}: ${st.slice(0, 120)}`);
    if (!problems.length) { console.log(`[migrations] ok, only adds: ${file}`); continue; }
    if (allowed) { console.log(`[migrations] allowed (${allowed.trim()}): ${file}`); continue; }
    failed = true;
    console.log(`::error file=${file}::This migration does more than add. If it is agreed, add "-- not-additive: allowed by <who> for ${folder}, <why>".`);
    for (const [why, st] of problems) console.log(`  - ${why}: ${st.slice(0, 160)}`);
  }
  if (history.length) {
    if (anyAllowed) console.log(`[migrations] existing migrations changed or removed, allowed by the line above:\n  ${history.join('\n  ')}`);
    else {
      failed = true;
      console.log('::error::Existing migrations were changed or removed. Applied migrations must not change. If this is an agreed new baseline, the added migration needs "-- not-additive: allowed by <who> for <its folder>, <why>".');
      console.log(`  ${history.join('\n  ')}`);
    }
  }
  if (failed) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
