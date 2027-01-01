// `npm run local`: EDWIND on this computer, with made-up data and no sign-in service. docs/operations.md, "Working
// on it locally". Everything answers on 127.0.0.1 only.
//   npm run local              the database in Docker, the data kept from last time
//   npm run local -- --fresh   the data made again from the picture check's made-up data
// Without Docker: LOCAL_DATABASE_SERVER=postgresql://<user>@127.0.0.1:<port>/postgres npm run local
//
// Nothing of this is in the app: it runs the app's dev server with the picture check's stand-in for the sign-in
// service, and opens a "door" on 127.0.0.1:8082 that signs the made-up person in. The stand-in refuses production
// and any database that isn't on this computer.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HERE = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);
const madeUp = require('../../tests/pictures/madeUp.cjs');
const { requireLocalDatabase, databaseAddress } = await import('../../tests/pictures/localDatabase.mjs');

const APP = { host: '127.0.0.1', port: 8081 };
const DOOR = { host: '127.0.0.1', port: 8082 };
const LOCAL = 'edwind_local'; // the data you work with; edwind_pictures stays as it was made
const PERSON_ID = 'user_localadmin01'; // as in signIn.cjs
const fresh = process.argv.includes('--fresh');

// 0. The database client. pnpm 10 doesn't run the packages' own build scripts at install, so it may not be made yet;
// made before anything here loads it. Nothing is asked of the database for it.
console.log('Preparing the database client ...');
execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'generate'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });

// 1. The database server: Docker, or one named in LOCAL_DATABASE_SERVER (on this computer only)
let server = process.env.LOCAL_DATABASE_SERVER;
if (!server) {
  console.log('Starting the database (Docker) ...');
  execFileSync('docker', ['compose', '-f', path.join(HERE, 'compose.yml'), 'up', '-d', '--wait'], { stdio: 'inherit' });
  server = 'postgresql://postgres:local-only@127.0.0.1:5433/postgres'; // compose.yml's made-up password
}
requireLocalDatabase(server);
const { DATA, createDatabase, dropDatabase, withDatabase } = await import('../../tests/pictures/database.mjs');
const exists = async (name) => (await withDatabase(server, 'postgres', (db) => db.$queryRawUnsafe('SELECT 1 FROM pg_database WHERE datname = $1', name))).length > 0;
// Which made-up data a database holds: a fingerprint of the files that make it, kept as the database's comment
const MADE_BY = ['tests/pictures/data.mjs', 'tests/pictures/madeUp.cjs', 'prisma/schema.prisma'];
const fingerprint = createHash('sha256').update(MADE_BY.map((file) => readFileSync(path.join(ROOT, file))).join('\0')).update(PERSON_ID).digest('hex').slice(0, 16);
const madeWith = async (name) => (await withDatabase(server, 'postgres', (db) => db.$queryRawUnsafe('SELECT shobj_description(oid, \'pg_database\') AS note FROM pg_database WHERE datname = $1', name)))[0]?.note ?? null;
const mark = (name) => withDatabase(server, 'postgres', (db) => db.$executeRawUnsafe(`COMMENT ON DATABASE "${name}" IS 'npm run local ${fingerprint}'`));
const stale = async (name) => { const note = await madeWith(name); return Boolean(note) && note !== `npm run local ${fingerprint}`; };

// 2. The made-up data, once; then a copy you work in, kept between runs
const env = { PATH: process.env.PATH, HOME: process.env.HOME };
if (fresh) {
  // Made again only when asked: the copy always, the made-up data when it is from other files or unknown
  if (await exists(LOCAL)) await dropDatabase(server, LOCAL);
  if ((await exists(DATA)) && (await madeWith(DATA)) !== `npm run local ${fingerprint}`) await dropDatabase(server, DATA);
}
if (!(await exists(DATA))) {
  console.log('Making the made-up data (about a minute, once) ...');
  execFileSync(process.execPath, [path.join(ROOT, 'tests/pictures/data.mjs')], { cwd: ROOT, stdio: 'inherit', env: { ...env, TEST_DATABASE_URL: server } });
  await mark(DATA);
}
if (!(await exists(LOCAL))) {
  await createDatabase(server, LOCAL, DATA);
  await withDatabase(server, LOCAL, (db) => db.$executeRawUnsafe('UPDATE users SET workos_user_id = $1 WHERE workos_user_id = $2', PERSON_ID, madeUp.PERSON.id));
  await mark(LOCAL);
  console.log(`The database "${LOCAL}" is new.`);
}
// Kept data from other files, or without the made-up person: say so, never make it again by itself
const person = await withDatabase(server, LOCAL, (db) => db.$queryRawUnsafe('SELECT 1 FROM users WHERE workos_user_id = $1', PERSON_ID));
if (person.length === 0 || (await stale(LOCAL)) || (await stale(DATA))) {
  console.error(`The kept data in "${LOCAL}" was made by another version of the made-up data${person.length ? '' : `, or has no person ${PERSON_ID}`}.`);
  console.error(`To make it again: npm run local -- --fresh  (what you changed in "${LOCAL}" goes). Nothing was changed.`);
  process.exit(1);
}
const DATABASE_URL = databaseAddress(server, LOCAL);

// 3. The app's dev server, with the stand-in loaded first
const app = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '--webpack', '-H', APP.host, '-p', String(APP.port)], {
  cwd: ROOT,
  stdio: 'inherit',
  env: {
    ...env,
    ...madeUp.APP_VALUES,
    DATABASE_URL,
    DIRECT_URL: DATABASE_URL,
    PLATFORM_ADMIN_USER_IDS: PERSON_ID,
    NEXT_PUBLIC_APP_URL: `http://${APP.host}:${APP.port}`,
    NODE_OPTIONS: `--require ${JSON.stringify(path.join(HERE, 'signIn.cjs'))}`
  }
});

// 4. The door: typed into the address bar, it signs the made-up person in and opens the app
const { createSessionToken } = await import(pathToFileURL(path.join(ROOT, 'src/lib/auth/sessionToken.js')).href);
const { markOf } = await import(pathToFileURL(path.join(ROOT, 'src/lib/auth/signIns.js')).href);
const ADDRESS = `${DOOR.host}:${DOOR.port}`;
/** Asks the app for the person's organization. While the dev server still starts or builds the route, waits (3 minutes at most) */
async function askApp(session) {
  const until = Date.now() + 3 * 60 * 1000;
  for (;;) {
    try {
      const answer = await fetch(`http://${APP.host}:${APP.port}/api/organization/initialize-session`, { method: 'POST', headers: { cookie: `edbahn_session=${session}` } });
      if (answer.status < 500 || Date.now() > until) return answer;
    } catch (error) {
      if (Date.now() > until) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
const door = createServer(async (request, response) => {
  // Cookies belong to one host name, and the app answers on 127.0.0.1: through "localhost" they would not count
  if (request.headers.host === `localhost:${DOOR.port}`) {
    response.writeHead(400, { 'content-type': 'text/plain' }).end(`Type http://${ADDRESS} instead: the app works on 127.0.0.1, not on localhost.`);
    return;
  }
  // Only a page opened by hand: not a link, a form or a script on another page
  if (request.headers.host !== ADDRESS || request.method !== 'GET' || request.headers['sec-fetch-site'] !== 'none') {
    response.writeHead(403, { 'content-type': 'text/plain' }).end('Type this address into the browser yourself.');
    return;
  }
  try {
    // The person's mark, so the door still works after "Sign out everywhere"
    const [person] = await withDatabase(server, LOCAL, (db) => db.$queryRawUnsafe('SELECT info FROM users WHERE workos_user_id = $1 LIMIT 1', PERSON_ID));
    const session = createSessionToken({ userId: PERSON_ID, sessionId: 'session_local', mark: markOf(person) }, { env: madeUp.APP_VALUES });
    const answer = await askApp(session);
    const organization = answer.headers.getSetCookie().map((cookie) => /^edwind_current_org=([^;]+)/.exec(cookie)?.[1]).find(Boolean);
    if (!organization) throw new Error(`the app answered ${answer.status}`);
    response.writeHead(302, {
      'set-cookie': [`edbahn_session=${session}; Path=/; HttpOnly; SameSite=Lax`, `edwind_current_org=${organization}; Path=/; SameSite=Lax`],
      location: `http://${APP.host}:${APP.port}/projects`
    }).end();
  } catch (error) {
    response.writeHead(503, { 'content-type': 'text/plain' }).end(`Not signed in: ${error.message}. Is the app ready on port ${APP.port}? Try again in a moment.`);
  }
});
door.listen(DOOR.port, DOOR.host, () => console.log(`\nWhen the app is ready, type http://${DOOR.host}:${DOOR.port} into the browser: it signs you in.\n`));

const stop = () => { door.close(); app.kill('SIGINT'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
app.on('exit', (code) => { door.close(); process.exit(code ?? 0); });
