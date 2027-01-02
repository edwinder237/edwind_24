// Makes the data of the timing check: about a million rows, in an empty database on this machine whose name begins with
// "timing". Once is enough, the check only reads. How to run it: docs/operations.md, "Checks".
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { requireEmpty, requireTimingDatabase } from './database.mjs';

const address = requireTimingDatabase(process.env.TEST_DATABASE_URL);
const name = new URL(address).pathname.slice(1);
const { withDatabase } = await import('../pictures/database.mjs');
const fail = (error) => { console.error(error.message.trim()); process.exit(1); };

await withDatabase(address, name, requireEmpty).catch(fail);
try {
  execFileSync(process.execPath, [createRequire(import.meta.url).resolve('prisma/build/index.js'), 'db', 'push', '--skip-generate'], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)), stdio: ['ignore', 'ignore', 'inherit'], env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: address, DIRECT_URL: address }
  });
  const statements = readFileSync(new URL('./data.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';').map((one) => one.trim()).filter(Boolean);
  await withDatabase(address, name, async (db) => {
    await db.$transaction(async (tx) => { for (const statement of statements) await tx.$executeRawUnsafe(statement); }, { timeout: 1_800_000 });
    await db.$executeRawUnsafe('VACUUM ANALYZE'); // PostgreSQL chooses by what it knows of the tables
  });
} catch (error) {
  fail(new Error(`The data could not be made. Drop the database "${name}" and make it again: ${error.message.trim()}`));
}
console.log(`Made-up data is ready in the local database "${name}".`);
