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
const VALUES = ['edwindblobs', 'pub-34f9e757e51b451ea7060249e757957c.r2.dev', 'r2.cloudflarestorage.com', 'api.cloudflare.com', 'gemini-2.5-flash-lite', "'America/Edmonton'", '"America/Edmonton"', 'support@edbahn.app', 'admin@email.edbahn.app', 'security@email.edbahn.app', 'googleapis.com/maps/api'];
// Addresses for help that the app showed before. Nobody is told to write there any more
const OLD_SUPPORT = ['support@edwind.com', 'support@email.edbahn.app'];
// Files that still write a value, and why. Only gets shorter.
const EXCEPTIONS = {
  // Shown when the server's answer names no model; the server always does
  'src/pages/internal/usage.js': ['gemini-2.5-flash-lite'],
  // Lists of every time zone a person can pick, not a default
  'src/utils/timezone.js': ["'America/Edmonton'"],
  'src/sections/apps/project-manager/Poject-page/Settings-tab/utils/constants.js': ["'America/Edmonton'"],
};

// What only one file on the server may hold. The screens have their own copies until they move to one way of fetching (M7)
const ON_THE_SERVER = { '12:00-13:00': MODULE, 'http://localhost': 'src/lib/appAddress.js', 'process.env.NEXT_PUBLIC_APP_URL': 'src/lib/appAddress.js' };

async function sourceFiles() {
  const names = await readdir(new URL('src/', root), { recursive: true });
  return names.filter((name) => /\.(js|jsx|mjs|cjs|ts|tsx)$/.test(name)).map((name) => `src/${name}`);
}

test('the values are today\'s', () => {
  assert.equal(constants.STORAGE_BUCKET, 'edwindblobs');
  assert.equal(constants.STORAGE_PUBLIC_BASE, 'https://pub-34f9e757e51b451ea7060249e757957c.r2.dev');
  assert.equal(constants.storageEndpoint('made-up-account'), 'https://made-up-account.r2.cloudflarestorage.com');
  assert.equal(constants.storageBucketAddress('made-up-account'), 'https://made-up-account.r2.cloudflarestorage.com/edwindblobs');
  assert.equal(constants.storageApiAddress('made-up-account'), 'https://api.cloudflare.com/client/v4/accounts/made-up-account/r2/buckets/edwindblobs');
  assert.equal(constants.AI_MODEL, 'gemini-2.5-flash-lite');
  assert.equal(constants.DEFAULT_TIME_ZONE, 'America/Edmonton');
  assert.equal(constants.SUPPORT_EMAIL, 'support@edbahn.app');
  assert.equal(constants.PLACES_API, 'https://maps.googleapis.com/maps/api/place');
});

test('emails have the senders of today, or the ones that are set', async () => {
  const { RESEND_FROM_EMAIL, RESEND_SECURITY_EMAIL } = process.env;
  const senders = async (from, security, run) => {
    for (const [name, value] of [['RESEND_FROM_EMAIL', from], ['RESEND_SECURITY_EMAIL', security]]) if (value) process.env[name] = value; else delete process.env[name];
    const { DEFAULT_FROM_EMAIL, SECURITY_EMAIL, EMAIL_SENDERS } = await import(`../../src/lib/email/resendClient.js?${run}`);
    return [DEFAULT_FROM_EMAIL, SECURITY_EMAIL, EMAIL_SENDERS.training];
  };
  try {
    assert.deepEqual(await senders(null, null, 'none'), ['EDBAHN <admin@email.edbahn.app>', 'security@email.edbahn.app', 'Training Schedule <admin@email.edbahn.app>']);
    assert.deepEqual(await senders('a@example.test', 'b@example.test', 'set'), ['EDBAHN <a@example.test>', 'b@example.test', 'Training Schedule <a@example.test>']);
  } finally {
    for (const [name, value] of Object.entries({ RESEND_FROM_EMAIL, RESEND_SECURITY_EMAIL })) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
});

test('a project for which nobody chose hours gets the ones of the database', async () => {
  const schema = await readFile(new URL('prisma/schema.prisma', root), 'utf8');
  const model = schema.match(/^model project_settings \{[\s\S]*?^\}/m)[0];
  const defaults = Object.fromEntries([...model.matchAll(/^ +(\w+) .*@default\(((?:"|\[).*)\)$/gm)].map(([, name, value]) => [name, JSON.parse(value)]));
  assert.deepEqual({ ...constants.NEW_PROJECT_SETTINGS }, defaults);
  assert.deepEqual(defaults, { startOfDayTime: '09:00', endOfDayTime: '17:00', lunchTime: '12:00-13:00', timezone: 'UTC', workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] });
  // One project can't change them for the next
  assert.throws(() => { constants.NEW_PROJECT_SETTINGS.timezone = 'Other'; }, TypeError);
  assert.throws(() => constants.NEW_PROJECT_SETTINGS.workingDays.push('saturday'), TypeError);
});

test('the app\'s own address: the one that is set, or this computer', async (t) => {
  const { appAddress } = await import('../../src/lib/appAddress.js');
  const before = { NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL, PORT: process.env.PORT };
  t.after(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  process.env.PORT = '3000';
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
  assert.equal(appAddress(), 'https://app.test');
  delete process.env.NEXT_PUBLIC_APP_URL;
  assert.equal(appAddress(), 'http://localhost:3000');
  delete process.env.PORT;
  assert.equal(appAddress(), 'http://localhost:8081');
});

test('on the server, one file writes these', async () => {
  const found = [];
  for (const file of await sourceFiles()) {
    if (!/^src\/(lib|pages\/api|utils)\//.test(file)) continue;
    const text = await readFile(new URL(file, root), 'utf8');
    for (const [value, home] of Object.entries(ON_THE_SERVER)) if (text.includes(value) !== (file === home)) found.push(`${file}: ${value}`);
  }
  assert.deepEqual(found, []);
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

test('one address for help, everywhere: no old one, and no setting that shows another', async () => {
  const shows = [];
  for (const file of await sourceFiles()) {
    const text = await readFile(new URL(file, root), 'utf8');
    for (const old of OLD_SUPPORT) assert.ok(!text.includes(old), `${file} still has ${old}`);
    if (/\bSUPPORT_EMAIL\b/.test(text) && file !== MODULE) {
      shows.push(file);
      assert.match(text, /import \{ SUPPORT_EMAIL \} from '(lib|\.\.\/\.\.(\/lib)?)\/constants(\.js)?';/, file);
    }
    if (/\bsupport@/i.test(text)) assert.equal(file, MODULE, 'import SUPPORT_EMAIL from src/lib/constants.js');
    if (text.includes('RESEND_SUPPORT_EMAIL')) assert.equal(file, 'src/lib/environment.js', 'the address is not a setting');
  }
  assert.deepEqual(shows.sort(), ['src/lib/email/templates/eventInvite.js', 'src/pages/api/contact.js', 'src/pages/cookie-preferences.js', 'src/pages/enterprise.js', 'src/pages/onboarding.js', 'src/pages/signup.js', 'src/pages/subscription-inactive.js', 'src/sections/landing/ContactBlock.js']);
});

test('both invitation emails show that address, whatever the host has set', async (t) => {
  process.env.RESEND_SUPPORT_EMAIL = 'other@host.test';
  t.after(() => { delete process.env.RESEND_SUPPORT_EMAIL; });
  const { generateEventInviteTemplate, generateScheduleSummaryTemplate } = await import('../../src/lib/email/templates/eventInvite.js');
  const event = { title: 'Sample event', startTime: new Date('2027-02-01T16:00:00Z'), endTime: new Date('2027-02-01T17:00:00Z'), timezone: 'UTC' };
  const about = { participantName: 'Sam Sample', projectTitle: 'Sample project' };
  for (const html of [generateEventInviteTemplate({ ...about, event }), generateScheduleSummaryTemplate({ ...about, events: [event] })]) {
    assert.deepEqual(html.match(/[\w.]+@[\w.]+/g), ['support@edbahn.app', 'support@edbahn.app'], 'the link and its text');
  }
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
  assert.match(inactive, /href=\{`mailto:\$\{SUPPORT_EMAIL\}`\}/);
  assert.match(inactive, /\{SUPPORT_EMAIL\}\n/);
  for (const file of ['src/pages/signup.js', 'src/pages/onboarding.js']) {
    assert.match(await read(file), /Need help\? Contact us at \{SUPPORT_EMAIL\}/, file);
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
