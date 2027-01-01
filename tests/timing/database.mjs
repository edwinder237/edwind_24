// The database of the timing check. An address on this machine can be a tunnel to another server, so the check works only
// in a database that somebody made for it: its name begins with "timing", and it is empty when the data goes in.
import { requireLocalDatabase } from '../pictures/localDatabase.mjs';

/** The address, or an error that does not repeat it: it can hold a password */
export function requireTimingDatabase(address) {
  if (!/^\/timing\w*$/.test(new URL(requireLocalDatabase(address)).pathname)) throw new Error('TEST_DATABASE_URL has to name a database that begins with "timing". Nothing was written.');
  return address;
}

/** Stops unless there is no table in it, in any schema */
export async function requireEmpty(db) {
  const [{ tables }] = await db.$queryRaw`SELECT count(*)::int AS "tables" FROM pg_class JOIN pg_namespace ON pg_namespace.oid = relnamespace
    WHERE relkind IN ('r', 'p', 'v', 'm', 'f') AND nspname NOT IN ('pg_catalog', 'information_schema') AND nspname NOT LIKE 'pg_toast%'`;
  if (tables > 0) throw new Error(`The database isn't empty: it has ${tables} tables. Nothing was written.`);
}

/** One connection, and the database itself refuses a write on it */
export function readingAddress(address) {
  const url = new URL(requireTimingDatabase(address));
  url.searchParams.set('connection_limit', '1');
  url.searchParams.set('options', '-c default_transaction_read_only=on');
  return url.href;
}

/** Stops unless the database refuses a write on this connection */
export async function requireReading(db) {
  const [{ value }] = await db.$queryRaw`SELECT current_setting('transaction_read_only') AS "value"`;
  if (value !== 'on') throw new Error('The database would accept a write. Nothing was asked.');
}
