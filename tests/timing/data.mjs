// Makes the data of the timing check: a new database on this machine with about a million rows. Once is enough, the
// check only reads. How to run it: docs/operations.md, "Checks".
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { databaseAddress, requireLocalDatabase } from '../pictures/localDatabase.mjs';

export const DATA = 'edwind_timing';

const server = requireLocalDatabase(process.env.TEST_DATABASE_URL);
const { createDatabase, dropDatabase, withDatabase } = await import('../pictures/database.mjs');
const address = databaseAddress(server, DATA);

try {
  await createDatabase(server, DATA);
} catch (error) {
  if (!/already exists/.test(error.message)) throw error;
  console.log(`The database "${DATA}" is already there. To make it again, drop it first.`);
  process.exit(1);
}
try {
  execFileSync(process.execPath, [createRequire(import.meta.url).resolve('prisma/build/index.js'), 'db', 'push', '--skip-generate'], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)), stdio: ['ignore', 'ignore', 'inherit'], env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: address, DIRECT_URL: address }
  });
  const statements = readFileSync(new URL('./data.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((one) => one.trim()).filter(Boolean);
  await withDatabase(server, DATA, async (db) => {
    await db.$transaction(async (tx) => { for (const statement of statements) await tx.$executeRawUnsafe(statement); }, { timeout: 1_800_000 });
    await db.$executeRawUnsafe('VACUUM ANALYZE'); // PostgreSQL chooses by what it knows of the tables
  });
} catch (error) {
  await dropDatabase(server, DATA); // made above, by this run
  console.error(`The data could not be made: ${error.message.trim()}`);
  process.exit(1);
}
console.log(`Made-up data is ready in the local database "${DATA}".`);
