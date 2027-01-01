// Prints one line of COUNTS about the database at DIRECT_URL, for the build log: the migration
// history (rows, finished, unfinished, rolled back, whether the baseline is recorded), the number
// of tables, and row estimates from PostgreSQL's statistics (the history table itself left out,
// so these must not move when only the history changes). It reads no table's rows: only the
// migration history table and the statistics views.
//
// This is a separate, short build-time process, not app code: it uses its own client on the
// direct address and disconnects when done. The app's rule (one shared client in
// src/lib/prisma.js, never $disconnect) protects the running server and does not apply here.
import prismaClient from '@prisma/client';

const { PrismaClient } = prismaClient;
const BASELINE = '20261231000000_baseline';

const db = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL });
try {
  const [{ exists }] = await db.$queryRawUnsafe(
    "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS exists");
  let history = { rows: 0, finished: 0, unfinished: 0, rolledBack: 0, baselineRecorded: false };
  if (exists) {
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
  console.log(JSON.stringify({ history, ...t }));
} finally {
  await db.$disconnect();
}
