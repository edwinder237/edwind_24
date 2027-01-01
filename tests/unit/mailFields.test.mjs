// Run with: node --test tests/unit/mailFields.test.mjs
// The routes that send mails, show what was sent, list notifications and take a feedback message say what they
// accept. Here: what the windows really send arrives, a refusal says what is wrong, and a mail goes to the people
// who were chosen and to nobody else. No mail leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
for (const name of ['RESEND_API_KEY', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up';
process.env.RESEND_TO_EMAIL = 'team@edbahn.test';
// The pauses between two mails, a hundred times shorter; and no cache keeps this file running
const { setInterval, setTimeout } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
globalThis.setTimeout = (work, pause, ...rest) => setTimeout(work, pause / 100, ...rest);
let mails;
let whenSent;
globalThis.fetch = async (url, { body }) => {
  assert.equal(new URL(url).pathname, '/emails');
  mails.push(JSON.parse(body));
  return whenSent?.() ?? Response.json({ id: `mail-${mails.length}` });
};

let store;
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const ORG = { organizationId: 'org-a', subOrganizationIds: [1], userId: 'user_SAM' };

const person = (name, sub_organization = 1) => ({ id: `p-${name}`, firstName: name, lastName: 'One', email: `${name.toLowerCase()}@one.test`, sub_organization });
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  mails = [];
  whenSent = undefined;
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'One' }],
    sub_organizations: [{ id: 1, title: 'Main', organizationId: 'org-a' }, { id: 9, title: 'Foreign', organizationId: 'org-b' }],
    subscriptions: [{ id: 1, organizationId: 'org-a', planId: 'professional', status: 'active' }],
    subscription_plans: [{ id: 1, planId: 'professional', name: 'Professional', isActive: true, features: [], resourceLimits: {} }],
    user: [{ id: 'sam', workos_user_id: 'user_SAM', email: 'sam@one.test', username: 'sam', firstName: 'Sam', lastName: 'Rivers' }],
    projects: [{ id: 10, title: 'Spring', sub_organizationId: 1 }, { id: 90, title: 'Foreign', sub_organizationId: 9 }],
    participants: [person('Ann'), person('Ben'), person('Cas'), person('Far', 9)],
    project_participants: ['Ann', 'Ben', 'Cas'].map((name, index) => ({ id: 501 + index, projectId: 10, participantId: `p-${name}`, status: 'active' })),
    toolAccesses: [['Ann', 'Studio', 'web'], ['Ann', 'Desk', null], ['Ben', 'Studio', 'web']].map(([name, tool, toolType], id) => ({ id, tool, toolType, username: `${name}-user`, accessCode: `code-${id}`, participantId: `p-${name}`, isActive: true })),
    groups: [{ id: 61, groupName: 'Blue', projectId: 10 }],
    group_participants: [501, 502].map((participantId, id) => ({ id, groupId: 61, participantId })),
    events: [{ id: 1, title: 'Morning', projectId: 10, start: new Date(Date.UTC(2026, 10, 2, 14)), end: new Date(Date.UTC(2026, 10, 2, 15)) }, { id: 91, title: 'Foreign', projectId: 90 }],
    event_attendees: [501, 502].map((enrolleeId, id) => ({ id, eventsId: 1, enrolleeId, attendance_status: 'scheduled' })),
    notifications: [[1, 1], [2, 1], [3, 9]].map(([id, sub_organizationId]) => ({ id, type: 'PROJECT_OVERDUE', title: `N${id}`, message: 'm', isRead: id === 2, sub_organizationId, createdAt: new Date(id * 1000) })),
    email_logs: Array.from({ length: 130 }, (_, id) => ({ id, sub_organizationId: id === 129 ? 9 : 1, recipientEmail: `x${id}@one.test`, subject: `S${id}`, emailType: id % 2 ? 'survey' : 'credentials', status: 'sent', deliveryStatus: id === 4 ? 'bounced' : null, projectId: id === 7 ? 10 : null, createdAt: new Date(Date.UTC(2026, 10, 1, id)) }))
  });
});

async function ask(path, method, { body, query = {} } = {}) {
  const { default: route } = await import(`../../src/pages/api/${path}.js`);
  const res = makeRes();
  try {
    // As a browser sends it
    await route[method]({ method, url: '/', query, body: body && JSON.parse(JSON.stringify(body)), headers: { 'x-forwarded-for': `made-up-${Math.random()}` }, cookies: { workos_user_id: ORG.userId }, orgContext: ORG, db: createScopedDb(ORG) }, res);
  } catch (error) {
    if (!error.statusCode) throw error;
    return { status: error.statusCode, body: error.toJSON() };
  }
  return { status: res.statusCode, body: res.body };
}
const wrong = async (...request) => { const { status, body } = await ask(...request); return [status, body.details?.fields ?? body.error ?? body.message]; };
const gotOne = () => mails.flatMap(({ to }) => to).sort();

// A row of the table of people, with everything around the number
const row = (name, id) => ({ id, status: 'active', note: null, group: [], participant: { ...person(name), role: { id: 7, title: 'Technician' }, toolAccesses: [{ id: 1, tool: 'Studio', accessCode: 'made-up' }] } });
const CHOSEN = [row('Ann', 501), row('Ben', 502)];
const STUDIO = { id: 1, tool: 'Studio', toolType: 'web', toolUrl: null, toolDescription: null, participantCount: 2 };

// ---------- mails ----------

test('tool logins, as the two windows send them', async () => {
  const { status, body } = await ask('email/send-credentials-batch', 'POST', { body: { participants: CHOSEN, credentials: [STUDIO, { tool: 'Desk', toolType: 'Tool' }], projectName: 'Training Project', projectId: 10, instructorEmail: null } });
  assert.deepEqual([status, body.summary], [200, { totalParticipants: 2, emailsSent: 2, emailsFailed: 0, emailsSkipped: 0, credentialTypes: 2 }]);
  assert.deepEqual(body.results.map(({ participantId, credentialsCount }) => [participantId, credentialsCount]), [[501, 2], [502, 1]], 'by the number of the row');
  assert.deepEqual(gotOne(), ['ann@one.test', 'ben@one.test']);
  assert.ok(mails[0].html.includes('code-0') && !JSON.stringify(mails).includes('made-up'), 'the login that is kept here, not the one in the request');

  // A tool that is kept without a kind may be named without one
  for (const desk of [{ tool: 'Desk' }, { tool: 'Desk', toolType: null }]) {
    const { body } = await ask('email/send-credentials-batch', 'POST', { body: { participants: CHOSEN, credentials: [desk], projectId: 10 } });
    assert.deepEqual([body.summary.emailsSent, body.summary.emailsSkipped], [1, 1], JSON.stringify(desk));
  }
});

test('a survey, as its window sends it, and without a project', async () => {
  const survey = { participants: CHOSEN, surveyUrl: 'https://forms.example.test/1', surveyTitle: 'How was it?', projectName: 'Training Project', projectId: 10, instructorName: null };
  assert.deepEqual((await ask('email/send-survey-batch', 'POST', { body: survey })).body.summary.emailsSent, 2);
  assert.ok(mails[0].html.includes('Spring'));
  assert.equal((await ask('email/send-survey-batch', 'POST', { body: { ...survey, participants: [{ participant: { id: 'p-Cas' } }], projectId: null, projectName: 'Of the sender', instructorName: 'Kim' } })).status, 200);
  assert.deepEqual([mails[2].to, mails[2].html.includes('Of the sender'), mails[2].html.includes('Kim')], [['cas@one.test'], true, true]);
});

const LINK = { eventId: 1, moduleTitle: 'Module', moduleUrl: 'https://files.example.test/1', activityTitle: 'Read' };
test('a module link goes to those who were chosen: nobody chosen is nobody', async () => {
  const { status, body } = await ask('email/send-module-link', 'POST', { body: { ...LINK, participantIds: ['p-Ben'] } });
  assert.deepEqual([status, body.summary.emailsSent, gotOne()], [200, 1, ['ben@one.test']]);
  mails = [];
  assert.deepEqual(await wrong('email/send-module-link', 'POST', { body: { ...LINK, participantIds: [] } }), [400, 'No valid participants found to send to']);
  for (const participantIds of [undefined, null, 'p-Ann', { id: 'p-Ann' }]) {
    const [refused, says] = await wrong('email/send-module-link', 'POST', { body: { ...LINK, participantIds } });
    assert.deepEqual([refused, Object.keys(says)], [400, ['participantIds']], String(participantIds));
  }
  // Somebody of the project who isn't at the session, and somebody of another organization
  assert.equal((await ask('email/send-module-link', 'POST', { body: { ...LINK, participantIds: ['p-Cas', 'p-Far'] } })).status, 400);
  assert.equal((await ask('email/send-module-link', 'POST', { body: { ...LINK, eventId: 91, participantIds: ['p-Far'] } })).status, 404);
  assert.deepEqual(mails, []);
});

test('a mail that can\'t be made is refused with what is wrong, and nobody gets one', async () => {
  const people = { participants: CHOSEN, projectId: 10 };
  const survey = { ...people, surveyUrl: 'https://forms.example.test/1', surveyTitle: 'T' };
  for (const [path, body, says] of [
    ['credentials-batch', { ...people }, { credentials: 'The list of tools is missing' }],
    ['credentials-batch', { ...people, credentials: [] }, 'No tool was chosen'],
    ['credentials-batch', { ...people, credentials: [{ toolType: 'web' }] }, { credentials: 'The list of tools can\'t be read: a tool can\'t be read: its name is missing' }],
    ['credentials-batch', { projectId: 10, credentials: [STUDIO] }, { participants: 'The list of people is missing' }],
    ['credentials-batch', { ...people, participants: [], credentials: [STUDIO] }, 'Nobody was chosen'],
    ['credentials-batch', { ...people, participants: [{ id: 501 }], credentials: [STUDIO] }, { participants: 'The list of people can\'t be read: a person can\'t be read: the person is missing' }],
    ['credentials-batch', { ...people, participants: Array(501).fill(CHOSEN[0]), credentials: [STUDIO] }, { participants: 'The list of people has more than 500 in it' }],
    ['credentials-batch', { ...people, projectId: 'ten', credentials: [STUDIO] }, { projectId: 'The project\'s number isn\'t a number' }],
    ['credentials-batch', { ...people, projectId: 90, credentials: [STUDIO] }, 'Project not found'],
    ['survey-batch', { ...survey, surveyUrl: null, surveyTitle: '' }, { surveyUrl: 'The survey link is missing', surveyTitle: 'The title of the survey is missing' }],
    ['survey-batch', { ...survey, surveyTitle: '  ' }, 'The title of the survey is missing'],
    ['survey-batch', { ...survey, surveyUrl: 'forms.example.test' }, 'The survey link must be a web address starting with http or https'],
    ['module-link', { ...LINK, eventId: 'x', moduleUrl: '', participantIds: ['p-Ann'] }, { eventId: 'The session\'s number isn\'t a number', moduleUrl: 'The module link is missing' }],
    ['module-link', { ...LINK, moduleTitle: ' ', participantIds: ['p-Ann'] }, 'The title of the module or of the activity is missing'],
    ['module-link', { ...LINK, activityTitle: ' ', participantIds: ['p-Ann'] }, 'The title of the module or of the activity is missing'],
    ['module-link', { ...LINK, moduleUrl: 'ftp://files.example.test', participantIds: ['p-Ann'] }, 'The module link must be a web address starting with http or https'],
  ]) assert.deepEqual(await wrong(`email/send-${path}`, 'POST', { body }), [says === 'Project not found' ? 404 : 400, says], JSON.stringify(body).slice(0, 150));
  assert.deepEqual(mails, []);
  assert.equal((store.tables.usage_logs ?? []).length, 0, 'and nothing is counted');
});

// The five windows that send a mail to each of several people, here to Ann and Ben
const TO_TWO = {
  'email/send-credentials-batch': { participants: CHOSEN, credentials: [STUDIO], projectId: 10 },
  'email/send-survey-batch': { participants: CHOSEN, surveyUrl: 'https://forms.example.test/1', surveyTitle: 'T', projectId: 10 },
  'email/send-module-link': { ...LINK, participantIds: ['p-Ann', 'p-Ben'] },
  'projects/send-calendar-invites-batch': { eventId: 1, participantIds: ['p-Ann', 'p-Ben'] },
  'projects/send-calendar-invites': { projectId: 10, groupIds: [61], events: [{ id: 1 }] },
};
const written = () => store.tables.email_logs.slice(130).map(({ resendEmailId, recipientEmail, status }) => [resendEmailId ?? null, recipientEmail, status]);
const BOTH = [['mail-1', 'ann@one.test', 'sent'], ['mail-2', 'ben@one.test', 'sent']];

for (const [path, body] of Object.entries(TO_TWO)) {
  test(`${path}: each mail is written down as soon as it is sent, and once`, async (t) => {
    const { mock } = t.mock.method(console, 'error');
    const before = [];
    whenSent = () => { before.push(written()); };
    assert.equal((await ask(path, 'POST', { body })).status, 200);
    assert.deepEqual(before, [[], BOTH.slice(0, 1)]);
    assert.equal(mock.callCount(), 0);
    assert.deepEqual(written(), BOTH);
    for (const { sub_organizationId, recipientName, recipientType, subject, projectId, projectTitle, sentByUserId } of store.tables.email_logs.slice(130)) {
      assert.deepEqual([sub_organizationId, recipientType, projectId, projectTitle, sentByUserId], [1, 'participant', 10, 'Spring', 'user_SAM']);
      assert.match(recipientName, /^(Ann|Ben) One$/);
      assert.ok(subject);
    }
  });

  test(`${path}: a list that fails or is slow doesn't stop the mails, and none goes out twice`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { createMany } = store.db.email_logs;
    store.db.email_logs.createMany = async () => { throw new Error('down'); };
    const { status, body: answer } = await ask(path, 'POST', { body });
    assert.deepEqual([status, gotOne(), written()], [200, ['ann@one.test', 'ben@one.test'], []]);

    // The first one is written only once the second is sent; the answer waits for both
    mails = [];
    let second;
    const secondSent = new Promise((resolve) => { second = resolve; });
    whenSent = () => { if (mails.length === 2) setTimeout(second, 5); };
    store.db.email_logs.createMany = async (args) => { await secondSent; return createMany(args); };
    const slow = await ask(path, 'POST', { body });
    assert.deepEqual([slow.status, gotOne(), written()], [200, ['ann@one.test', 'ben@one.test'], BOTH]);
    assert.deepEqual(slow.body.summary, answer.summary);
  });

  test(`${path}: a list that never answers holds the answer for a few seconds only, and the log says so once`, async (t) => {
    const said = [];
    t.mock.method(console, 'error', (line) => { said.push(line); });
    const { createMany } = store.db.email_logs;
    const takes = [createMany, () => new Promise(() => {})];
    store.db.email_logs.createMany = (args) => takes.shift()(args);
    assert.equal((await ask(path, 'POST', { body })).status, 200);
    assert.deepEqual([gotOne(), written()], [['ann@one.test', 'ben@one.test'], BOTH.slice(0, 1)]);
    assert.deepEqual(said, ["[EmailLogger] The database didn't answer in time: 1 of 2 emails may be missing in the log"]);
  });

  test(`${path}: a mail that the service refuses is written down as not sent, and the next one goes out`, async (t) => {
    t.mock.method(console, 'error', () => {});
    whenSent = () => (mails.length === 1 ? Response.json({ name: 'validation_error', message: 'Refused', statusCode: 422 }, { status: 422 }) : undefined);
    assert.equal((await ask(path, 'POST', { body })).status, 200);
    assert.deepEqual(written(), [[null, 'ann@one.test', 'failed'], BOTH[1]]);
  });
}

// ---------- what was sent ----------

test('the email log: page by page, and by its filters', async () => {
  const log = async (query) => { const { status, body } = await ask('communications/email-log', 'GET', { query }); return status === 200 ? { ...body.pagination, subjects: body.emails.map(({ subject }) => subject) } : body.details.fields; };
  const first = await log({ page: '1', pageSize: '50' });
  assert.deepEqual([first.total, first.page, first.pageSize, first.totalPages, first.subjects[0], first.subjects.length], [129, 1, 50, 3, 'S128', 50]);
  assert.deepEqual((await log({ page: '3', pageSize: '50' })).subjects.length, 29);
  assert.deepEqual([await log({}), await log({ page: '', pageSize: '' })], [first, first]);
  // At most 100 on a page, and then the next page goes on where this one ended
  const [one, two] = [await log({ pageSize: '500' }), await log({ page: '2', pageSize: '500' })];
  assert.deepEqual([one.subjects.length, two.subjects.length, one.totalPages, new Set([...one.subjects, ...two.subjects]).size], [100, 29, 2, 129]);

  for (const [query, subjects] of [
    [{ deliveryStatus: 'bounced' }, ['S4']],
    [{ projectId: '10' }, ['S7']],
    [{ search: 's12', emailType: 'survey', status: 'sent', deliveryStatus: 'pending' }, ['S127', 'S125', 'S123', 'S121']],
    [{ startDate: '2026-11-05', endDate: '2026-11-05', sortOrder: 'asc', pageSize: '2' }, ['S96', 'S97']],
    [{ endDate: '2026-11-01', pageSize: '1' }, ['S23']], // the whole last day
    [{ sortBy: 'recipientEmail', sortOrder: 'asc', pageSize: '2' }, ['S0', 'S100']],
  ]) assert.deepEqual((await log(query)).subjects, subjects, JSON.stringify(query));

  // Whole days in UTC, whatever the clock of the server says
  const clock = process.env.TZ;
  try {
    for (const zone of ['America/Toronto', 'Asia/Tokyo']) {
      process.env.TZ = zone;
      assert.deepEqual([await log({ startDate: '2026-11-05', endDate: '2026-11-05' })].map(({ total, subjects }) => [total, subjects[0], subjects.at(-1)]), [[24, 'S119', 'S96']], zone);
    }
  } finally {
    if (clock === undefined) delete process.env.TZ; else process.env.TZ = clock;
  }

  assert.deepEqual(await log({ page: '0', pageSize: 'all', projectId: 'x', startDate: 'soon', endDate: '2026-02-30', sortBy: 'password', sortOrder: 'up' }), {
    page: 'The page is lower than 1', pageSize: 'The number on a page isn\'t a number', projectId: 'The project\'s number isn\'t a number',
    startDate: 'The first day can\'t be read', endDate: 'The last day can\'t be read',
    sortBy: 'The order isn\'t one of: createdAt, recipientEmail, emailType, status, deliveryStatus, subject', sortOrder: 'The direction isn\'t one of: asc, desc',
  });
  assert.deepEqual(await log({ page: '100001' }), { page: 'The page is higher than 100000' });
});

// ---------- notifications ----------

test('notifications: the list as the bell asks for it, and a page that isn\'t one', async () => {
  const list = async (query) => { const { status, body } = await ask('notifications/index', 'GET', { query }); return status === 200 ? [body.notifications.map(({ id }) => id), body.total, body.unreadCount] : body.details.fields; };
  assert.deepEqual(await list({ page: '1', limit: '20' }), [[2, 1], 2, 1]);
  assert.deepEqual(await list({}), [[2, 1], 2, 1]);
  assert.deepEqual(await list({ page: '2', limit: '1' }), [[1], 2, 1]);
  assert.deepEqual([await list({ unreadOnly: 'true' }), await list({ unreadOnly: 'false' })], [[[1], 1, 1], [[2, 1], 2, 1]]);
  assert.deepEqual(await list({ page: '-1', limit: '0', unreadOnly: 'maybe' }), { page: 'The page is lower than 1', limit: 'The number on a page is lower than 1', unreadOnly: 'Only the unread ones isn\'t a yes or a no' });
  store.tables.notifications.push(...Array.from({ length: 150 }, (_, id) => ({ ...store.tables.notifications[0], id: 1000 + id })));
  assert.equal((await list({ limit: '1000000' }))[0].length, 100);
});

test('read: one of them, or all, and only the organization\'s own', async () => {
  const read = () => store.tables.notifications.filter(({ isRead }) => isRead).map(({ id }) => id);
  assert.equal((await ask('notifications/mark-read', 'PATCH', { body: { id: 1 } })).status, 200);
  assert.deepEqual(read(), [1, 2]);
  store.tables.notifications.forEach((one) => { one.isRead = false; });
  assert.deepEqual(await wrong('notifications/mark-read', 'PATCH', { body: { id: 1, all: 'yes' } }), [400, { all: 'All of them isn\'t a yes or a no' }]);
  assert.deepEqual(await wrong('notifications/mark-read', 'PATCH', { body: { all: false } }), [400, 'No notification was chosen']);
  assert.deepEqual(read(), []);
  assert.equal((await ask('notifications/mark-read', 'PATCH', { body: { all: true } })).status, 200);
  assert.deepEqual(read(), [1, 2]);
});

// ---------- feedback ----------

test('feedback, as the profile menu sends it; a message that is too short or too long isn\'t sent', async () => {
  const message = { type: 'bug', message: 'The agenda is empty', userName: 'Kim', userEmail: 'kim@one.test', organizationName: 'One' };
  assert.equal((await ask('feedback/index', 'POST', { body: message })).status, 200);
  assert.ok(mails[0].html.includes('The agenda is empty') && mails[0].html.includes('One') && !JSON.stringify(mails).includes('kim@one.test'));
  assert.equal((await ask('feedback/index', 'POST', { body: { type: 'bug', message: 'x'.repeat(2000) } })).status, 200);
  mails = [];
  for (const [body, says] of [
    [undefined, { type: 'The type is missing', message: 'The message is missing' }],
    [{ ...message, type: 'x'.repeat(51) }, { type: 'The type is longer than 50 characters' }],
    [{ ...message, message: 'x'.repeat(2001) }, { message: 'The message is longer than 2000 characters' }],
    [{ ...message, message: '   short    ' }, 'Message must be at least 10 characters'],
  ]) assert.deepEqual(await wrong('feedback/index', 'POST', { body }), [400, says]);
  assert.deepEqual(mails, []);
});
