// Times the routes that read, on the big made-up database: node tests/timing/take.mjs <label> [--app <folder>] [--only <text>]
//
// Each request runs 12 times on one connection. That matters: PostgreSQL plans a question for its own values five times,
// and from the 6th time on it may keep one general plan for all. A question that is quick the first time can be slow
// from then on, and the running app is always past the 6th time. How to run and read it: docs/operations.md, "Checks".
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { databaseAddress, requireLocalDatabase } from '../pictures/localDatabase.mjs';
import { PERSON, REQUESTS } from './requests.mjs';

const TIMES = 12;
const { values: { app = fileURLToPath(new URL('../../', import.meta.url)), only = '' }, positionals: [label] } = parseArgs({ allowPositionals: true, options: { app: { type: 'string' }, only: { type: 'string' } } });
if (!/^[\w-]+$/.test(label ?? '')) throw new Error('Give the set a name, for example: node tests/timing/take.mjs before');
const inApp = (file) => pathToFileURL(path.resolve(app, file)).href;

// One connection, and the database itself refuses a write on it
const address = new URL(databaseAddress(requireLocalDatabase(process.env.TEST_DATABASE_URL), 'edwind_timing'));
address.searchParams.set('connection_limit', '1');
address.searchParams.set('options', '-c default_transaction_read_only=on');

const print = console.log;
for (const name of ['log', 'info', 'warn', 'error']) console[name] = () => {}; // the routes' own lines
for (const name of ['STRIPE_SECRET_KEY', 'WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'RESEND_API_KEY']) process.env[name] = 'made-up';
globalThis.fetch = () => Promise.reject(new Error('Nothing leaves this machine'));

// The client of src/lib/prisma.js, on this database, and it says what it asks
const { PrismaClient } = createRequire(inApp('package.json'))('@prisma/client');
const { OMITTED_FIELDS } = await import(inApp('src/lib/prisma/omittedFields.js'));
const { keepDeletedRecords } = await import(inApp('src/lib/prisma/softDelete.js'));
const client = new PrismaClient({ datasourceUrl: address.href, log: [{ emit: 'event', level: 'query' }], omit: OMITTED_FIELDS });
const asked = [];
client.$on('query', ({ duration, query }) => asked.push({ ms: duration, query }));
globalThis.prisma = client.$extends(keepDeletedRecords);

register(inApp('tests/helpers/routeLoader.mjs'));
const { callRoute } = await import(inApp('tests/helpers/stubDb.mjs'));
const round = (ms) => Math.round(ms * 10) / 10;

const set = {};
for (const [name, requests] of Object.entries(REQUESTS).filter(([name]) => name.includes(only))) {
  const file = inApp(`src/pages/api/${name}.js`);
  if (!existsSync(fileURLToPath(file))) { print(`${name}: not in this app`); continue; }
  const { default: route } = await import(file);
  for (const [which, { method, ...sent }] of Object.entries(requests)) {
    const times = []; // the quickest of some counts: what else the machine does only adds to it
    const counts = []; // the middle one counts: a question can be told so late that the next time has it
    let answer, slowest;
    for (let time = 1; time <= TIMES; time += 1) {
      asked.length = 0;
      const start = performance.now();
      answer = await callRoute(route, method, { ...structuredClone(sent), orgContext: structuredClone(PERSON), cookies: { workos_user_id: PERSON.userId } });
      times.push(performance.now() - start);
      await new Promise((resolve) => setTimeout(resolve, 10)); // its questions are told a moment later
      counts.push(asked.length);
      if (time > 6) slowest = [slowest, ...asked].filter(Boolean).reduce((a, b) => (b.ms > a.ms ? b : a));
    }
    const one = { status: answer.statusCode, size: JSON.stringify(answer.body ?? null).length, questions: counts.toSorted((a, b) => a - b)[TIMES / 2], first: round(Math.min(...times.slice(1, 5))), later: round(Math.min(...times.slice(7))), slowest };
    set[`${name} ${which}`] = one;
    print(`${`${name} ${which}`.padEnd(48)} ${one.status}  ${String(one.questions).padStart(3)} questions  ${String(one.first).padStart(7)} ms, later ${one.later}`);
  }
}
const out = fileURLToPath(new URL('./out/', import.meta.url));
mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, `${label}.json`), JSON.stringify(set, null, 1));
await client.$disconnect(); // this script's own client, not the app's
