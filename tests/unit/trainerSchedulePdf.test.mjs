// Run with: node --test tests/unit/trainerSchedulePdf.test.mjs
// The trainer schedule's PDF is made in memory, without a browser: it shows the email's values,
// every name keeps its letters (a letter the font lacks becomes a neutral sign), it loads nothing
// from an address, and the email always goes out, with the PDF or saying it is missing.
// Made-up data only; nothing leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { register, syncBuiltinESMExports } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';
import { pdfPagesText } from '../helpers/pdfText.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
for (const name of ['RESEND_API_KEY', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up';
const root = process.cwd();

// The email service, as this machine sees it: every email it is asked to send is kept here
const sent = [];
const stored = new Map(); // the organization's own storage: address → picture
globalThis.fetch = async (request, options) => {
  const url = String(request?.url ?? request);
  if (/resend/.test(url)) { sent.push(JSON.parse(options.body)); return Response.json({ id: 'made-up-email' }); }
  if (stored.has(url)) return new Response(stored.get(url).bytes, { status: 200, headers: { 'content-type': stored.get(url).type } });
  throw new Error(`no test reaches ${url}`);
};
const refuse = () => { throw new Error('no test reaches the network'); };
http.request = refuse; https.request = refuse;
syncBuiltinESMExports();
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();

let store;
useAsSharedClient(() => store);

const { renderTrainerSchedulePdf, trainerScheduleDocument, FONT_FOLDER } = await import('../../src/lib/projects/trainerSchedulePdf.js');
const { fontCoverage, printableText, MISSING_SIGN } = await import('../../src/lib/projects/fontCoverage.js');
const { scheduleLabels } = await import('../../src/lib/projects/trainerScheduleHtml.js');
const route = (await import('../../src/pages/api/projects/trainer-schedule.js')).default;
const { makeSchedulePdf, PDF_BUDGET_MS } = await import('../../src/lib/projects/schedulePdfJob.js');

/** Sends the schedule of these events by the route, catching its error lines; the answer, the lines and the time. */
async function send(eventIds) {
  const res = makeRes();
  const lines = [];
  const { error } = console;
  console.error = (...parts) => lines.push(parts);
  const started = Date.now();
  try {
    await route.POST({ method: 'POST', url: '/api/projects/trainer-schedule', query: {}, orgContext: structuredClone(OWN_CONTEXT), headers: {}, cookies: {},
      body: { action: 'send', projectId: 1301, events: eventIds.map((id) => ({ id })), trainerEmails: ['trainer@example.test'], includePdf: true } }, res);
  } finally { console.error = error; }
  const [, facts] = lines.find(([label]) => /Error generating PDF/.test(label)) ?? [];
  return { body: res.body, status: res.statusCode, reason: facts?.reason ?? null, ms: Date.now() - started };
}

/** The answer and its email agree: with the PDF and said so, or without it, said so, and the reason named. */
function checkEmail(answer, email, reasons) {
  assert.equal(answer.status, 200);
  assert.deepEqual([answer.body.success, answer.body.pdfRequested], [true, true]);
  assert.ok(email, 'the email went out');
  if (answer.body.pdfAttached === true) {
    assert.equal(email.attachments?.length, 1, 'said attached: the PDF is there');
    assert.equal(Buffer.from(email.attachments[0].content, 'base64').subarray(0, 5).toString(), '%PDF-');
    assert.equal(answer.reason, null, 'no error line');
  } else {
    assert.equal(answer.body.pdfAttached, false);
    assert.equal(email.attachments, undefined, 'said missing: no PDF');
    assert.ok(reasons.includes(answer.reason), `a named stop, not ${answer.reason}`);
  }
}

const fontFile = (name) => path.join(root, FONT_FOLDER, name);
const covers = fontCoverage(readFileSync(fontFile('LiberationSans-Regular.ttf')));
const coversBold = fontCoverage(readFileSync(fontFile('LiberationSans-Bold.ttf')));

// Made-up schedules
const at = (day, hour) => new Date(Date.UTC(2027, 1, day, hour + 7)).toISOString();
const event = (title, day, from, to, groups = [], people = []) => ({
  title, start: at(day, from), end: at(day, to),
  event_groups: groups.map((groupName) => ({ groups: { groupName } })),
  event_attendees: people.map(([firstName, lastName]) => ({ attendanceType: 'individual', enrollee: { participant: { firstName, lastName } } })),
});
const member = (firstName, lastName) => ({ participant: { participant: { firstName, lastName } } });
const WIDE_NAMES = [['Łucja', 'Wiśniewska'], ['Şükrü', 'Yılmaz'], ['Ελένη', 'Παπαδοπούλου'], ['François', 'Lévêque'], ['Nguyễn', 'Thị'], ['Пётр', 'Иванов']];
const SCHEDULE = {
  projectTitle: 'Formation des équipes',
  projectGroups: [{ groupName: 'Équipe Château', participants: WIDE_NAMES.map(([first, last]) => member(first, last)) }],
  events: [event('Accueil', 1, 9, 10, ['Équipe Château'], WIDE_NAMES), event('Pratique 🎯 培训', 2, 9, 12)],
  dailyFocusData: { '2027-02-01': 'Découvrir les outils' },
  timezone: 'America/Montreal',
  language: 'fr',
};
const LONG = {
  ...SCHEDULE,
  language: 'en',
  events: Array.from({ length: 30 }, (_, i) => [event(`Module ${i + 1}`, 1 + (i % 28), 9, 12), event(`Workshop ${i + 1}`, 1 + (i % 28), 13, 16)]).flat(),
};

/** Every string a react-pdf element tree shows, and its images. */
function contents(element, found = { text: [], images: [] }) {
  if (element === null || element === undefined || element === false) return found;
  if (typeof element === 'string' || typeof element === 'number') { found.text.push(String(element)); return found; }
  if (Array.isArray(element)) { element.forEach((child) => contents(child, found)); return found; }
  if (element.props?.src !== undefined) found.images.push(element.props.src);
  contents(element.props?.children, found);
  return found;
}

const PNG = `data:image/png;base64,${readFileSync(path.join(root, 'public', 'favicon.png')).toString('base64')}`;

test('when the PDF cannot be made, the email goes out all the same and the answer says so', async () => {
  // Without its font files the PDF cannot be made
  const empty = mkdtempSync(path.join(tmpdir(), 'no-fonts-'));
  process.chdir(empty);
  try {
    store = createSchemaDb(twoOrganizations());
    const res = makeRes();
    const lines = [];
    const { error } = console;
    console.error = (...parts) => lines.push(parts);
    try {
      await route.POST({ method: 'POST', url: '/api/projects/trainer-schedule', query: {}, orgContext: structuredClone(OWN_CONTEXT), headers: {}, cookies: {},
        body: { action: 'send', projectId: 1301, events: [{ id: 1951 }], trainerEmails: ['trainer@example.test'], includePdf: true } }, res);
    } finally { console.error = error; }
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.success, res.body.pdfRequested, res.body.pdfAttached], [true, true, false]);
    assert.equal(sent.length, 1, 'the email went out');
    assert.equal(sent[0].attachments, undefined, 'without a PDF');
    const [label, facts] = lines.find(([label]) => /Error generating PDF/.test(label));
    assert.match(label, /Error generating PDF/);
    assert.equal(facts.route, '/api/projects/trainer-schedule');
  } finally {
    process.chdir(root);
    rmSync(empty, { recursive: true, force: true });
    sent.length = 0;
  }
});

test('the email carries its PDF', async () => {
  store = createSchemaDb(twoOrganizations());
  const res = makeRes();
  await route.POST({ method: 'POST', url: '/api/projects/trainer-schedule', query: {}, orgContext: structuredClone(OWN_CONTEXT), headers: {}, cookies: {},
    body: { action: 'send', projectId: 1301, events: [{ id: 1951 }, { id: 1953 }], trainerEmails: ['trainer@example.test'], includePdf: true } }, res);
  assert.deepEqual([res.body.success, res.body.pdfRequested, res.body.pdfAttached], [true, true, true], JSON.stringify(res.body));
  assert.equal(sent.length, 1);
  const [attachment] = sent[0].attachments;
  assert.match(attachment.filename, /_Schedule\.pdf$/);
  assert.equal(Buffer.from(attachment.content, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.match(sent[0].html, /<html/, 'the email itself is the schedule, as before');
  sent.length = 0;
});

test('a WebP logo from the organization\'s own storage is in the PDF, as a picture', async () => {
  const { LOGO_STORAGE_BASE } = await import('../../src/lib/projects/pdfImages.js');
  const { default: sharp } = await import('sharp');
  const address = `${LOGO_STORAGE_BASE}/organizations/${OWN_CONTEXT.organizationId}_1700000000000.webp`;
  stored.set(address, { type: 'image/webp', bytes: await sharp({ create: { width: 300, height: 100, channels: 3, background: '#1d4f91' } }).webp().toBuffer() });
  try {
    for (const [showLogo, images] of [[true, 1], [false, 0]]) {
      store = createSchemaDb(twoOrganizations());
      store.tables.organizations.find((row) => row.id === OWN_CONTEXT.organizationId).logo_url = address;
      const res = makeRes();
      await route.POST({ method: 'POST', url: '/api/projects/trainer-schedule', query: {}, orgContext: structuredClone(OWN_CONTEXT), headers: {}, cookies: {},
        body: { action: 'send', projectId: 1301, events: [{ id: 1951 }], trainerEmails: ['trainer@example.test'], includePdf: true, showLogo } }, res);
      assert.equal(res.body.pdfAttached, true, JSON.stringify(res.body));
      const pdf = Buffer.from(sent.at(-1).attachments[0].content, 'base64').toString('latin1');
      assert.equal((pdf.match(/\/Subtype \/Image/g) || []).length, images, showLogo ? 'the logo is in the PDF' : 'no logo asked for');
    }
  } finally { stored.clear(); sent.length = 0; }
});

test('a group of 300 people runs over the pages: nobody is cut off', async () => {
  const everyone = Array.from({ length: 300 }, (_, i) => member(`Person${String(i).padStart(3, '0')}`, 'Sample'));
  const pdf = await renderTrainerSchedulePdf({ ...SCHEDULE, language: 'en', projectGroups: [{ groupName: 'Everyone', participants: everyone }, { groupName: 'Small', participants: [member('Łucja', 'Wiśniewska')] }] });
  const pages = pdfPagesText(pdf);
  const names = pages.flat().filter((piece) => /^Person\d{3} Sample$/.test(piece));
  assert.equal(new Set(names).size, 300, `${new Set(names).size} of 300 names in the PDF`);
  assert.ok(pages.filter((page) => page.some((piece) => /^Person\d{3} Sample$/.test(piece))).length >= 3, 'over several pages');
  assert.ok(pages.flat().includes('Łucja Wiśniewska'));
});

test('six schedules sent at once through the route: every email goes out, each with its PDF or saying it is missing', async () => {
  store = createSchemaDb(twoOrganizations());
  const lines = [];
  const { error } = console;
  console.error = (...parts) => lines.push(parts);
  let answers;
  try {
    answers = await Promise.all(Array.from({ length: 6 }, async () => {
      const res = makeRes();
      await route.POST({ method: 'POST', url: '/api/projects/trainer-schedule', query: {}, orgContext: structuredClone(OWN_CONTEXT), headers: {}, cookies: {},
        body: { action: 'send', projectId: 1301, events: [{ id: 1951 }, { id: 1953 }], trainerEmails: ['trainer@example.test'], includePdf: true } }, res);
      return res.body;
    }));
  } finally { console.error = error; }
  assert.equal(sent.length, 6, 'six emails');
  for (const body of answers) assert.deepEqual([body.success, body.pdfRequested, typeof body.pdfAttached], [true, true, 'boolean']);
  const withPdf = sent.filter((email) => email.attachments?.length === 1);
  for (const email of withPdf) assert.equal(Buffer.from(email.attachments[0].content, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.equal(withPdf.length + sent.filter((email) => email.attachments === undefined).length, 6, 'each email has its PDF or none');
  assert.equal(withPdf.length, answers.filter((body) => body.pdfAttached).length, 'as many PDFs as answers say');
  // One PDF is drawn at a time: on a slow or busy machine the last in line may run out of time, and says so
  const stops = lines.filter(([label]) => /Error generating PDF/.test(label)).map(([, facts]) => facts?.reason);
  assert.equal(stops.length, 6 - withPdf.length, 'each missing PDF has its error line');
  for (const reason of stops) assert.equal(reason, 'PDF_TIMEOUT');
  assert.ok(withPdf.length >= 1, 'the line moves: at least the first gets its PDF');
  sent.length = 0;
});

test('a day taller than a page runs over the pages, one whole event at a time, and stays readable', async () => {
  const minute = (m) => new Date(Date.UTC(2027, 1, 1, 14, m)).toISOString();
  const events = Array.from({ length: 90 }, (_, i) => event(`Session ${String(i).padStart(2, '0')}`, 1, 9, 10)).map((item, i) => ({ ...item, start: minute(i * 5), end: minute(i * 5 + 5) }));
  events.push(event('Next day', 3, 9, 10));
  const pages = pdfPagesText(await renderTrainerSchedulePdf({ ...SCHEDULE, language: 'en', events }));
  const onPage = pages.map((page) => page.filter((piece) => /Session \d\d/.test(piece)).length);
  assert.equal(onPage.reduce((a, b) => a + b, 0), 90, 'every event is there');
  assert.ok(onPage.filter((count) => count > 0).length >= 2, `the day runs over pages: ${onPage.join(', ')}`);
  assert.ok(pages.flat().some((piece) => /Next day/.test(piece)));
  // An ordinary day still stays on one page
  const short = pdfPagesText(await renderTrainerSchedulePdf({ ...SCHEDULE, language: 'en', events: events.slice(0, 6) }));
  assert.equal(short.filter((page) => page.some((piece) => /Session \d\d/.test(piece))).length, 1);
});

test('500 events, the most one request may name: the email goes out within the budget, with the PDF or saying why not', async () => {
  store = createSchemaDb(twoOrganizations());
  const ids = Array.from({ length: 500 }, (_, i) => 60_000 + i);
  store.tables.events.push(...ids.map((id, i) => ({ id, title: `Event ${i} with a title of a usual length`, projectId: 1301, courseId: 1701, roomId: 1851, timezone: 'UTC', allDay: false, start: new Date(Date.UTC(2027, 0, 1 + i, 16)), end: new Date(Date.UTC(2027, 0, 1 + i, 17)) })));
  const answer = await send(ids);
  assert.equal(sent.length, 1, 'the email went out');
  // How far the drawing gets depends on the machine: finished, or stopped by time or by memory
  checkEmail(answer, sent[0], ['PDF_TIMEOUT', 'PDF_MEMORY']);
  if (answer.reason === 'PDF_TIMEOUT') assert.ok(answer.ms >= PDF_BUDGET_MS - 500, `stopped at the budget: ${answer.ms} ms`);
  assert.ok(answer.ms < PDF_BUDGET_MS + 2000, `${answer.ms} ms: the budget, well within the host's limit`);
  sent.length = 0;
});

test('a PDF that cannot be finished in time: the email goes out at the budget, without the PDF, and says so (on any machine)', async () => {
  store = createSchemaDb(twoOrganizations());
  // A drawing that never ends takes the line first, so this schedule's PDF surely runs out of time
  const dir = mkdtempSync(path.join(tmpdir(), 'pdf-worker-'));
  const never = path.join(dir, 'never.mjs');
  writeFileSync(never, 'for (;;) {}\n');
  let ahead;
  let started;
  const running = new Promise((resolve) => { started = resolve; });
  const parked = makeSchedulePdf({ params: { events: [] }, logoData: null }, { budgetMs: 60_000, workerFile: pathToFileURL(never), onWorker: (worker) => { ahead = worker; started(); } }).catch((error) => error.code);
  try {
    // Only once it is drawing: a PDF still finishing from an earlier test may hold the line a moment
    await running;
    const answer = await send([1951, 1953]);
    assert.equal(sent.length, 1, 'the email went out');
    checkEmail(answer, sent[0], ['PDF_TIMEOUT']);
    assert.equal(answer.body.pdfAttached, false, 'without the PDF');
    assert.equal(answer.reason, 'PDF_TIMEOUT', 'and the reason is the time budget');
    assert.ok(answer.ms >= PDF_BUDGET_MS - 500 && answer.ms < PDF_BUDGET_MS + 1500, `${answer.ms} ms`);
  } finally {
    await ahead?.terminate();
    await parked;
    rmSync(dir, { recursive: true, force: true });
    sent.length = 0;
  }
});

test('a PDF is made for a short and a long schedule; a long one runs over several pages', async () => {
  const short = await renderTrainerSchedulePdf(SCHEDULE);
  const long = await renderTrainerSchedulePdf(LONG);
  for (const pdf of [short, long]) assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const pages = (pdf) => pdf.toString('latin1').match(/\/Type \/Page\b/g).length;
  assert.equal(pages(short), 1);
  assert.ok(pages(long) >= 3, `${pages(long)} pages`);
});

test('every name keeps its letters: Polish, Turkish, Greek, French, Vietnamese, Cyrillic', () => {
  const document = trainerScheduleDocument({ ...SCHEDULE, covers });
  const page = [document.props.children].flat()[0];
  assert.equal(page.props.style.fontFamily, 'Liberation Sans', 'the page is written in the font that has these letters');
  const { text } = contents(document);
  const shown = text.join('\n');
  for (const [first, last] of WIDE_NAMES) {
    assert.ok(shown.includes(`${first} ${last}`), `${first} ${last}`);
    for (const char of `${first}${last}`) assert.ok(covers(char.codePointAt(0)) && coversBold(char.codePointAt(0)), `the font draws ${char}`);
  }
  for (const label of [...Object.values(scheduleLabels('fr')), ...Object.values(scheduleLabels('en'))]) {
    assert.equal(printableText(label, covers), label, `the font draws "${label}"`);
  }
});

test('a letter the font lacks (emoji, Chinese) becomes a neutral sign: no gap, no failure', async () => {
  assert.ok(covers(MISSING_SIGN.codePointAt(0)) && coversBold(MISSING_SIGN.codePointAt(0)), 'the font draws the sign itself');
  const { text } = contents(trainerScheduleDocument({ ...SCHEDULE, covers }));
  const titles = text.join('\n');
  assert.ok(titles.includes(`Pratique ${MISSING_SIGN} ${MISSING_SIGN}${MISSING_SIGN}`), titles);
  assert.doesNotMatch(titles, /🎯|培|训/);
  // One sign for one character as a reader sees it, even when it is made of several code points
  assert.equal(printableText('a 👨‍👩‍👧 b', covers), `a ${MISSING_SIGN} b`);
  assert.equal(printableText('café\nthé', covers), 'café\nthé', 'line breaks stay');
  assert.equal(printableText(null, covers), '');
  const pdf = await renderTrainerSchedulePdf({ ...SCHEDULE, projectTitle: '🎉🎉 培训 ★', dailyFocusData: { '2027-02-01': '😀\u{10FFFF}' } });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});

test('only a day that has a focus says something about one', () => {
  const about = (focusOfDays) => contents(trainerScheduleDocument({ ...SCHEDULE, dailyFocusData: focusOfDays, covers })).text.filter((text) => /focus|découvrir|disponible/i.test(text));
  assert.deepEqual(about(SCHEDULE.dailyFocusData), ['Focus du jour', 'Découvrir les outils']);
  assert.deepEqual(about({}), []);
});

test('the logo is placed only when it is given as PNG or JPEG data; an address is never placed', () => {
  const placed = (logoData, showLogo = true) => contents(trainerScheduleDocument({ ...SCHEDULE, logoData, showLogo, covers })).images;
  assert.deepEqual(placed(PNG), [PNG]);
  assert.deepEqual(placed(PNG, false), [], 'the sender chose no logo');
  for (const logoData of ['https://example.test/logo.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,not base64!', 'javascript:alert(1)', null, 42]) {
    assert.deepEqual(placed(logoData), [], String(logoData));
  }
});

test('the font is ours, on disk, with its licence next to it', () => {
  for (const name of ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf', 'OFL.txt']) assert.ok(existsSync(fontFile(name)), name);
  const licence = readFileSync(fontFile('OFL.txt'), 'utf8');
  assert.match(licence, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(licence, /Copyright \(c\) 2012 Red Hat, Inc\. with Reserved Font Name Liberation\./);
  const config = readFileSync(path.join(root, 'next.config.js'), 'utf8');
  assert.match(config, /'\/api\/projects\/trainer-schedule': \['\.\/src\/lib\/projects\/fonts\/\*\*', '\.\/\.next\/server\/chunks\/schedule-pdf-worker\.js'\]/, 'the font files and the worker ship with the route');
  const job = readFileSync(path.join(root, 'src/lib/projects/schedulePdfJob.js'), 'utf8');
  assert.match(job, /new Worker\(\/\* webpackChunkName: "schedule-pdf-worker" \*\/ new URL\('\.\/pdfWorker\.js', import\.meta\.url\), options\)/, 'the name the build gives the worker');
});

test('the zone beside the hours is the one of the sessions\' days, in the mail and in the PDF', async () => {
  const { buildTrainerScheduleHtml, timezoneLabel } = await import('../../src/lib/projects/trainerScheduleHtml.js');
  const at = (iso) => ({ id: iso, title: 'Made-up session', start: new Date(iso), end: new Date(iso), event_groups: [], event_attendees: [] });
  const winter = [at('2027-01-11T14:00:00Z')]; // 09:00 in Toronto, standard time
  const summer = [at('2027-07-12T13:00:00Z')]; // 09:00 in Toronto, summer time
  assert.equal(timezoneLabel('America/Toronto', winter), 'America/Toronto GMT-5');
  assert.equal(timezoneLabel('America/Toronto', summer), 'America/Toronto GMT-4', 'whatever day it is sent on');
  assert.equal(timezoneLabel('America/Toronto', [...winter, ...summer]), 'America/Toronto', 'two offsets in one schedule: the name alone');
  assert.equal(timezoneLabel('America/Toronto', []), 'America/Toronto');
  assert.equal(timezoneLabel('Not/A_Zone', summer), 'Not/A Zone', 'an unknown zone: its name, no offset');
  for (const [events, label] of [[winter, 'America/Toronto GMT-5'], [summer, 'America/Toronto GMT-4'], [[...winter, ...summer], 'America/Toronto']]) {
    const given = { ...SCHEDULE, events, timezone: 'America/Toronto', language: 'en', showTimezone: true };
    const { text } = contents(trainerScheduleDocument({ ...given, covers }));
    assert.ok(text.join('').includes(`(${label})`), `PDF: ${label}`);
    assert.ok(buildTrainerScheduleHtml(given).includes(`(${label})</span>`), `mail: ${label}`);
    const hours = text.join('\n');
    assert.match(hours, /09:00/, 'the hours are the sessions\' own, as before');
  }
});
