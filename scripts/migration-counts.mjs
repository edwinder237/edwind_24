// Prints one line of COUNTS about the database at DIRECT_URL, for the build log: the migration
// history (rows, finished, unfinished, rolled back, whether the baseline is recorded, and which of
// this release's migrations it does not have yet), the number
// of tables, and row estimates from PostgreSQL's statistics (the history table itself left out,
// so these must not move when only the history changes). It reads no table's rows: only the
// migration history table and the statistics views.
//
// This is a separate, short build-time process, not app code: it uses its own client on the
// direct address and disconnects when done. The app's rule (one shared client in
// src/lib/prisma.js, never $disconnect) protects the running server and does not apply here.
import { existsSync, readdirSync } from 'node:fs';
import prismaClient from '@prisma/client';

const { PrismaClient } = prismaClient;
const BASELINE = '20261231000000_baseline';

// The migrations this release carries: folders in prisma/migrations with a migration.sql.
const local = readdirSync('prisma/migrations', { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(`prisma/migrations/${d.name}/migration.sql`))
  .map((d) => d.name).sort();

// On any error it prints only an error code (e.g. {"error":"P1001"}), never Prisma's message,
// which can name the database's host, port, database or role.
// Prisma often leaves the code empty for connection errors, so the kind of failure is matched here
// and only its standard code is printed.
const KINDS = [
  [/authentication failed|password authentication|credentials .* are not valid/i, 'P1000'],
  [/can't reach database server|could not translate host|getaddrinfo|ENOTFOUND|ECONNREFUSED/i, 'P1001'],
  [/database .* does not exist/i, 'P1003'],
  [/timed out|timeout/i, 'P1008'],
  [/permission denied|access denied/i, 'P1010'],
];
const code = (e) => {
  if (e?.errorCode) return e.errorCode;
  if (/^P\d{4}$/.test(e?.code || '')) return e.code;
  const message = String(e?.message || '');
  return (message.match(/\bP\d{4}\b/) || [])[0] || (KINDS.find(([re]) => re.test(message)) || [, 'unknown'])[1];
};

const db = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL, log: [] });
try {
  const [{ exists }] = await db.$queryRawUnsafe(
    "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS exists");
  let history = { rows: 0, finished: 0, unfinished: 0, rolledBack: 0, baselineRecorded: false };
  let finishedNames = [];
  if (exists) {
    finishedNames = (await db.$queryRawUnsafe(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'))
      .map((r) => r.migration_name);
    const [h] = await db.$queryRawUnsafe(`
      SELECT count(*)::int AS rows,
             count(*) FILTER (WHERE finished_at IS NOT NULL)::int AS finished,
             count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::int AS unfinished,
             count(*) FILTER (WHERE rolled_back_at IS NOT NULL)::int AS "rolledBack",
             bool_or(migration_name = $1 AND finished_at IS NOT NULL) AS "baselineRecorded"
      FROM _prisma_migrations`, BASELINE);
    history = { ...h, baselineRecorded: Boolean(h.baselineRecorded) };
  }
  const [t] = await db.$queryRawUnsafe(`
    SELECT count(*)::int AS tables,
           coalesce(sum(n_live_tup), 0)::bigint::text AS "estimatedRows",
           md5(coalesce(string_agg(relname || ':' || n_live_tup, ',' ORDER BY relname), '')) AS "countsFingerprint"
    FROM pg_stat_user_tables WHERE schemaname = 'public' AND relname <> '_prisma_migrations'`);
  // "pending": this release's migrations that the history does not record as finished.
  const pending = local.filter((n) => !finishedNames.includes(n));
  console.log(JSON.stringify({ historyTable: Boolean(exists), history, pending, ...t }));
} catch (e) {
  console.log(JSON.stringify({ error: code(e) }));
  process.exitCode = 2;
} finally {
  await db.$disconnect().catch(() => {});
}
