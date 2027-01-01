// Run with: node --test tests/unit/localRun.test.mjs
// `npm run local` (scripts/local/) runs the app on this computer with made-up data and the picture check's stand-in
// for the sign-in service. None of it may reach the app's own code, and all of it stays on this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (file) => readFileSync(ROOT + file, 'utf8');

test('the app\'s own code knows nothing of the local run or the stand-in', () => {
  const naming = globSync('src/**/*.{js,jsx,mjs,cjs}', { cwd: ROOT }).filter((file) => /scripts\/local|signInStandIn|tests\/pictures|user_localadmin01/.test(read(file)));
  assert.deepEqual(naming, []);
  assert.doesNotMatch(read('next.config.js'), /scripts\/local|signInStandIn/);
});

test('everything answers on this computer only', () => {
  const compose = read('scripts/local/compose.yml');
  const ports = [...compose.matchAll(/^\s*-\s*"([^"]+)"\s*$/gm)].map(([, port]) => port).filter((port) => /:\d+:\d+$|^\d+:\d+$/.test(port));
  assert.deepEqual(ports, ['127.0.0.1:5433:5432'], 'the database is published on 127.0.0.1 only');
  const run = read('scripts/local/run.mjs');
  assert.match(run, /const APP = \{ host: '127\.0\.0\.1'/);
  assert.match(run, /const DOOR = \{ host: '127\.0\.0\.1'/);
  assert.match(run, /'-H', APP\.host/);
  assert.match(run, /requireLocalDatabase\(server\)/, 'a database elsewhere is refused');
  assert.doesNotMatch(run, /NODE_ENV/, 'the dev server decides that itself');
});

test('the door signs in only when its address is typed by hand', () => {
  const run = read('scripts/local/run.mjs');
  assert.match(run, /request\.headers\['sec-fetch-site'\] !== 'none'/);
  assert.match(run, /request\.headers\.host !== ADDRESS/, 'only 127.0.0.1:8082, where the cookies then count for the app');
  assert.match(run, /location: `http:\/\/\$\{APP\.host\}:\$\{APP\.port\}\/projects`/);
});

test('the dev server loads the stand-in, which refuses production and a database elsewhere', () => {
  assert.match(read('scripts/local/signIn.cjs'), /require\('\.\.\/\.\.\/tests\/pictures\/signInStandIn\.cjs'\)/);
  const standIn = read('tests/pictures/signInStandIn.cjs');
  assert.match(standIn, /NODE_ENV === 'production'\) throw/);
  assert.match(standIn, /requireLocalDatabase\(process\.env\.DATABASE_URL\)/);
});

test('kept data is made again only when asked (--fresh), and no volume is removed', () => {
  const run = read('scripts/local/run.mjs');
  const fresh = /if \(fresh\) \{([\s\S]*?)\n\}/.exec(run)?.[1] ?? '';
  assert.equal((run.match(/dropDatabase\(/g) ?? []).length, (fresh.match(/dropDatabase\(/g) ?? []).length, 'a database is dropped only under --fresh');
  assert.ok((fresh.match(/dropDatabase\(/g) ?? []).length > 0);
  assert.match(run, /never make it again by itself/);
  assert.doesNotMatch(run + read('scripts/local/compose.yml'), /down\s+-v|volume rm|--volumes/);
});

test('the database client is made before anything loads it (pnpm 10 skips the packages\' build scripts)', () => {
  const run = read('scripts/local/run.mjs');
  const generate = run.indexOf("'generate'");
  assert.ok(generate > 0, 'prisma generate runs');
  assert.ok(generate < run.indexOf("import('../../tests/pictures/database.mjs')"), 'before the database helpers load the client');
  assert.ok(generate < run.indexOf('src/lib/auth/'), 'before the app\'s own files');
});
