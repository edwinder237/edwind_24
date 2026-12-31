// The picture check (tests/pictures) signs in a made-up person and writes
// made-up data. These tests hold its limits: this machine only, never
// production, never part of the app. The pictures themselves are taken by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isLocalDatabase, databaseAddress } from '../pictures/localDatabase.mjs';
import { differences } from '../pictures/differences.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LOCAL = 'postgresql://postgres@127.0.0.1:5432/postgres';
const run = (args, env = {}) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
/** Runs a line of code in a process that has the stand-in loaded, as the app has. */
const withStandIn = (code, env = {}) => run(['--require', `${ROOT}tests/pictures/signInStandIn.cjs`, '-e', code], { DATABASE_URL: LOCAL, ...env });

test('only a plain address on this machine is a local database', () => {
  for (const address of [LOCAL, 'postgres://user:password@localhost/app', 'postgresql://postgres@[::1]:5544/app']) assert.equal(isLocalDatabase(address), true, address);
  for (const address of [
    undefined, '', 'localhost', 'mysql://localhost/app', 'postgresql:///app', 'postgresql://db.example.test/app', 'postgresql://localhost.example.test/app',
    'postgresql://localhost@db.example.test/app', 'postgresql://localhost,db.example.test/app', 'postgresql://127.0.0.1.example.test/app', 'postgresql://localhost/app?host=db.example.test', 'postgresql://0.0.0.0/app'
  ]) assert.equal(isLocalDatabase(address), false, String(address));
});

test('a database name replaces the one in the address, and only on this machine', () => {
  assert.equal(databaseAddress(LOCAL, 'edwind_pictures'), 'postgresql://postgres@127.0.0.1:5432/edwind_pictures');
  assert.throws(() => databaseAddress('postgresql://db.example.test/app', 'edwind_pictures'), /not a plain address on this machine/);
});

for (const [script, ...args] of [['data.mjs'], ['take.mjs', 'before']]) {
  test(`${script} stops at once when the database is not on this machine, and does not print the address`, () => {
    const { status, stdout, stderr } = run([`tests/pictures/${script}`, ...args], { TEST_DATABASE_URL: 'postgresql://user:hunter2@db.example.test/app' });
    assert.notEqual(status, 0);
    assert.match(stderr, /not a plain address on this machine.*Nothing was written/);
    assert.doesNotMatch(stdout + stderr, /hunter2|db\.example\.test/);
  });

  test(`${script} does not use the app's own DATABASE_URL`, () => {
    const { status, stderr } = run([`tests/pictures/${script}`, ...args], { DATABASE_URL: LOCAL });
    assert.notEqual(status, 0);
    assert.match(stderr, /Set TEST_DATABASE_URL/);
  });
}

test('the sign-in stand-in refuses production and a database elsewhere', () => {
  assert.equal(withStandIn('').status, 0);
  const production = withStandIn('', { NODE_ENV: 'production' });
  assert.notEqual(production.status, 0);
  assert.match(production.stderr, /does not run in production/);
  assert.notEqual(withStandIn('', { DATABASE_URL: 'postgresql://db.example.test/app' }).status, 0);
  assert.notEqual(withStandIn('', { DATABASE_URL: '' }).status, 0);
});

test('with the stand-in, the app listens on 127.0.0.1 only', () => {
  const listen = (...args) => withStandIn(`require('node:http').createServer().listen(${args.join()}).on('listening', function () { console.log(this.address().address); this.close(); })`);
  assert.equal(listen('0', '"127.0.0.1"').stdout.trim(), '127.0.0.1');
  assert.equal(listen('{ port: 0, host: "127.0.0.1" }').stdout.trim(), '127.0.0.1');
  for (const args of [['0'], ['0', '"0.0.0.0"'], ['0', '"::"'], ['{ port: 0 }']]) assert.match(listen(...args).stderr, /listens on 127\.0\.0\.1 only/, args.join());
});

test('with the stand-in, sign-in is answered here and nothing outside is reached', () => {
  const { stdout } = withStandIn(`
    const why = (error) => (error.cause ?? error).message;
    (async () => {
      const users = await (await fetch('https://api.workos.com/user_management/users/anyone')).json();
      const memberships = await (await fetch('https://api.workos.com/user_management/organization_memberships?user_id=x')).json();
      console.log(users.email, memberships.data[0].organization_id);
      console.log(await fetch('https://example.test/').catch(why));
      console.log(await new Promise((done) => require('node:https').get('https://example.test/').on('error', (error) => done(why(error)))));
      const server = require('node:http').createServer((req, res) => res.end('here')).listen(0, '127.0.0.1', async () => {
        console.log(await (await fetch('http://127.0.0.1:' + server.address().port)).text());
        process.exit();
      });
    })();`);
  assert.deepEqual(stdout.trim().split('\n'), ['local.admin@example.test org_local', 'Outside services are off in the picture check.', 'Outside services are off in the picture check.', 'here']);
});

test('no file of the app mentions the picture check', () => {
  const files = readdirSync(`${ROOT}src`, { recursive: true }).filter((file) => /\.(js|jsx|mjs|cjs|ts|tsx|json)$/.test(file)).map((file) => `src/${file}`);
  assert.ok(files.length > 500);
  for (const file of [...files, 'next.config.js', 'package.json']) assert.doesNotMatch(readFileSync(ROOT + file, 'utf8'), /signInStandIn|tests\/pictures/, file);
});

test('the comparison names what changed, and counts what only moved', () => {
  const row = (element, text, y, colour = 'black', width = 50) => [element, text, 0, y, width, 20, colour, 'white', '14px', '0', '0', 'none', '0', 'none', '1', 'none'];
  const before = [row('h1', 'Day 1', 0), row('span', 'Late', 30), row('span', 'Late', 60), row('p', 'Old', 90)];
  assert.deepEqual(differences(before, before), { changes: [], moved: 0, renamed: 0 });
  assert.deepEqual(differences(before, [row('h1', 'Day 2', 0), row('span', 'Late', 30), row('span', 'Late', 60, 'red', 50.5), row('p', 'New', 95)]), { changes: ['gone: p', 'new: p', 'colour: span: black → red'], moved: 0, renamed: 0 });
  assert.deepEqual(differences(before, before.map((entry) => entry.with(3, entry[3] + 10))), { changes: [], moved: 4, renamed: 0 });
});

test('an element whose package renamed its classes is the same element, and its look still counts', () => {
  const row = (element, colour) => [element, 'Late', 0, 30, 50, 20, colour, 'white', '14px', '0', '0', 'none', '0', 'none', '1', 'none'];
  assert.deepEqual(differences([row('div.MuiTabs-flexContainer', 'black')], [row('div.MuiTabs-list', 'black')]), { changes: [], moved: 0, renamed: 1 });
  assert.deepEqual(differences([row('div.MuiTabs-flexContainer', 'black')], [row('div.MuiTabs-list', 'red')]), { changes: ['colour: div.MuiTabs-flexContainer: black → red'], moved: 0, renamed: 1 });
  assert.deepEqual(differences([row('div.MuiTabs-list', 'black')], [row('span.MuiTabs-list', 'black')]).changes, ['gone: div.MuiTabs-list', 'new: span.MuiTabs-list']);
});
