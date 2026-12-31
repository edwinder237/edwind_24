// Makes the data the pictures show: a new database on this machine, filled by
// the project's own seed files and a few more rows. Once is enough: every set
// of pictures works on a copy. How to run it: docs/operations.md, "Checks".
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { requireLocalDatabase, databaseAddress } from './localDatabase.mjs';
import madeUp from './madeUp.cjs';

const server = requireLocalDatabase(process.env.TEST_DATABASE_URL);
const { DATA, createDatabase, dropDatabase, withDatabase } = await import('./database.mjs');
const { START, PERSON, ORGANIZATION } = madeUp;

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const address = databaseAddress(server, DATA);
const run = (...args) =>
  execFileSync(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'], env: { PATH: process.env.PATH, HOME: process.env.HOME, TZ: 'UTC', DATABASE_URL: address, DIRECT_URL: address } });
// A seed file, with the clock at the made-up moment: its dates are the same on any day
const CLOCK = `data:text/javascript,${encodeURIComponent(`import madeUp from ${JSON.stringify(new URL('./madeUp.cjs', import.meta.url))}; madeUp.fixClock(madeUp.START);`)}`;
const seed = (file, ...args) => run('--import', CLOCK, `prisma/${file}`, ...args);

// The project of seed-corporate.js, the last one made: the pictures open it (screens.mjs)
const PROJECT = '(SELECT max(id) FROM projects)';
const EXTRA_ROWS = [
  `UPDATE organizations SET workos_org_id = '${ORGANIZATION.id}'`,
  `UPDATE users SET workos_user_id = '${PERSON.id}', email = '${PERSON.email}', "isActive" = true, "sub_organizationId" = (SELECT id FROM sub_organizations LIMIT 1)`,
  `INSERT INTO subscriptions ("organizationId", "planId", status, "currentPeriodEnd", "stripeSubscriptionId", "updatedAt") SELECT id, 'enterprise', 'active', '2099-01-01', 'sub_local', now() FROM organizations`,
  `INSERT INTO groups ("groupName", "projectId", "chipColor") VALUES ('Morning group', ${PROJECT}, '#1976d2'), ('Afternoon group', ${PROJECT}, '#d32f2f')`,
  `INSERT INTO group_participants ("groupId", "participantId") SELECT (SELECT id FROM groups WHERE "groupName" = CASE WHEN n <= 3 THEN 'Morning group' ELSE 'Afternoon group' END), id
    FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM project_participants WHERE "projectId" = ${PROJECT}) AS enrolled WHERE n <= 5`,
  `INSERT INTO course_checklist_items ("courseId", title, description, category, priority, "itemOrder", "participantOnly", "updatedAt") VALUES
    (6, 'Book the room', 'For the whole day', 'logistics', 'high', 1, false, now()), (6, 'Send the reading list', 'One week before', 'preparation', 'medium', 2, false, now()),
    (7, 'Print the exercises', NULL, 'materials', 'low', 1, false, now()), (8, 'Bring a laptop', 'With the sample file', 'preparation', 'high', 1, true, now())`,
  `INSERT INTO course_assessments ("courseId", title, description, "maxScore", "passingScore", "assessmentOrder", "createdBy", "updatedAt") VALUES
    (6, 'Presentation test', 'Ten minutes', 100, 70, 1, 'seed', now()), (7, 'Planning quiz', 'Twenty questions', 20, 14, 1, 'seed', now())`
];

const began = new Date().toISOString();
// Dates the database filled in by itself while this ran become the made-up moment too
const ONE_MOMENT = `DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND data_type LIKE 'timestamp%' LOOP
    EXECUTE format('UPDATE %I SET %I = %L WHERE %I BETWEEN %L AND now()', c.table_name, c.column_name, '${new Date(START).toISOString()}', c.column_name, '${began}');
  END LOOP; END $$`;

try {
  await createDatabase(server, DATA);
} catch (error) {
  if (!/already exists/.test(error.message)) throw error;
  console.log(`The database "${DATA}" is already there. To make it again, drop it first.`);
  process.exit(1);
}
try {
  run(createRequire(import.meta.url).resolve('prisma/build/index.js'), 'db', 'push', '--skip-generate');
  for (const file of ['seed-roles.js', 'seed-permissions.js', 'seed-subscriptions.js', 'seed.js']) seed(file);
  const [ids] = await withDatabase(server, DATA, (db) => db.$queryRawUnsafe('SELECT o.id AS org, s.id AS sub FROM organizations o JOIN sub_organizations s ON s."organizationId" = o.id LIMIT 1'));
  seed('seed-corporate.js', ids.org, String(ids.sub));
  await withDatabase(server, DATA, async (db) => {
    for (const statement of [...EXTRA_ROWS, ONE_MOMENT]) await db.$executeRawUnsafe(statement);
  });
} catch (error) {
  await dropDatabase(server, DATA); // made above, by this run
  console.error(`The data could not be made: ${error.message.trim()}`);
  process.exit(1);
}
console.log(`Made-up data is ready in the local database "${DATA}".`);
