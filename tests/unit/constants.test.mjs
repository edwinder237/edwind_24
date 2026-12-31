// Run with: node --test tests/unit/constants.test.mjs
// Fixed values used in more than one place are written once, in src/lib/constants.js, with their
// values of today. No other file in src writes them, apart from the exceptions listed here; that
// list may only get shorter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { register } from 'node:module';

register('../helpers/routeLoader.mjs', import.meta.url);
const constants = await import('../../src/lib/constants.js');
const root = new URL('../../', import.meta.url);

const MODULE = 'src/lib/constants.js';
// The written-out values that only the constants module may hold
const VALUES = ['edwindblobs', 'pub-34f9e757e51b451ea7060249e757957c.r2.dev', 'r2.cloudflarestorage.com', "'America/Edmonton'", '"America/Edmonton"', 'support@edbahn.app', 'support@edwind.com'];
// Files that still write a value, and why. Only gets shorter.
const EXCEPTIONS = {
  // Lists of every time zone a person can pick, not a default
  'src/utils/timezone.js': ["'America/Edmonton'"],
  'src/sections/apps/project-manager/Poject-page/Settings-tab/utils/constants.js': ["'America/Edmonton'"],
};

async function sourceFiles() {
  const names = await readdir(new URL('src/', root), { recursive: true });
  return names.filter((name) => /\.(js|jsx|mjs|cjs|ts|tsx)$/.test(name)).map((name) => `src/${name}`);
}

test('the values are today\'s', () => {
  assert.equal(constants.STORAGE_BUCKET, 'edwindblobs');
  assert.equal(constants.STORAGE_PUBLIC_BASE, 'https://pub-34f9e757e51b451ea7060249e757957c.r2.dev');
  assert.equal(constants.storageEndpoint('made-up-account'), 'https://made-up-account.r2.cloudflarestorage.com');
  assert.equal(constants.storageBucketAddress('made-up-account'), 'https://made-up-account.r2.cloudflarestorage.com/edwindblobs');
  assert.equal(constants.DEFAULT_TIME_ZONE, 'America/Edmonton');
  assert.equal(constants.SUPPORT_EMAIL_EDBAHN, 'support@edbahn.app');
  assert.equal(constants.SUPPORT_EMAIL_EDWIND, 'support@edwind.com');
});

test('no other file writes these values, apart from the listed exceptions', async () => {
  const found = [];
  for (const file of await sourceFiles()) {
    if (file === MODULE) continue;
    const text = await readFile(new URL(file, root), 'utf8');
    for (const value of VALUES) {
      if (text.includes(value) && !(EXCEPTIONS[file] ?? []).includes(value)) found.push(`${file}: ${value}`);
    }
  }
  assert.deepEqual(found, [], 'import it from src/lib/constants.js');
});

test('every exception is still needed: the list only gets shorter', async () => {
  for (const [file, values] of Object.entries(EXCEPTIONS)) {
    const text = await readFile(new URL(file, root), 'utf8');
    for (const value of values) assert.ok(text.includes(value), `${file} no longer writes ${value}: take it off the list`);
  }
});

test('each place shows what it showed before', async () => {
  const { buildTrainerScheduleHtml } = await import('../../src/lib/projects/trainerScheduleHtml.js');
  const html = buildTrainerScheduleHtml({ projectTitle: 'Sample', events: [{ title: 'Sample event', start: '2027-02-01T16:00:00Z', end: '2027-02-01T17:00:00Z' }] });
  assert.match(html, /America\/Edmonton/, 'the schedule\'s time zone when none is given');

  const read = (file) => readFile(new URL(file, root), 'utf8');
  const inactive = await read('src/pages/subscription-inactive.js');
  assert.match(inactive, /href=\{`mailto:\$\{SUPPORT_EMAIL_EDBAHN\}`\}/);
  assert.match(inactive, /\{SUPPORT_EMAIL_EDBAHN\}\n/);
  for (const file of ['src/pages/signup.js', 'src/pages/onboarding.js']) {
    assert.match(await read(file), /Need help\? Contact us at \{SUPPORT_EMAIL_EDWIND\}/, file);
  }
  const schedule = await read('src/pages/api/projects/trainer-schedule.js');
  assert.match(schedule, /safeTimeZone\(req\.body\.timezone, DEFAULT_TIME_ZONE\)/);
});

test('the app\'s image service fetches nothing from hosts where anyone can put a file', async () => {
  const config = await readFile(new URL('next.config.js', root), 'utf8');
  // The image service's own list (the browser's img-src policy is another matter: it fetches nothing on the server)
  const patterns = config.slice(config.indexOf('remotePatterns'), config.indexOf(']', config.indexOf('remotePatterns')));
  assert.ok(patterns.includes('hostname'), 'the list is where it was');
  for (const host of ['i.ibb.co', 'lh3.googleusercontent.com']) assert.ok(!patterns.includes(host), host);
  // and no screen shows a picture from another site through it: every next/image picture is one of the app's own
  for (const file of await sourceFiles()) {
    const text = await readFile(new URL(file, root), 'utf8');
    if (!/from ['"]next\/(legacy\/)?image['"]/.test(text)) continue;
    for (const [, source] of text.matchAll(/<Image\b[^>]*\bsrc=\{?["'`]?([^"'`}\s>]+)/g)) {
      assert.ok(!/^(https?:)?\/\//.test(source), `${file}: ${source}`);
    }
  }
});
