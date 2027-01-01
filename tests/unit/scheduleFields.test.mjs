// Run with: node --test tests/unit/scheduleFields.test.mjs
// The trainer schedule and the invitations of an agenda say what they accept. Here: what the windows really send
// arrives, a refusal says what is wrong, and a mail goes to the people who were chosen and to nobody else. No mail
// leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
for (const name of ['RESEND_API_KEY', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up';
// The pauses between two mails, a hundred times shorter; and no cache keeps this file running
const { setInterval, setTimeout } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
globalThis.setTimeout = (work, pause, ...rest) => setTimeout(work, pause / 100, ...rest);
let mails;
globalThis.fetch = async (url, { body }) => {
  assert.equal(new URL(url).pathname, '/emails');
  mails.push(JSON.parse(body));
  return Response.json({ id: `mail-${mails.length}` });
};

let store;
useAsSharedClient(() => store);
const person = (name, sub_organization = 1) => ({ id: `p-${name}`, firstName: name, lastName: 'One', email: `${name.toLowerCase()}@one.test`, sub_organization });
const session = (id, more) => ({ id, projectId: 10, title: `Session ${id}`, eventType: 'course', start: new Date('2027-01-04T15:00:00Z'), end: new Date('2027-01-04T17:00:00Z'), timezone: 'America/Toronto', meetingLink: 'https://meet.example.test/own', ...more });
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  mails = [];
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'One' }],
    sub_organizations: [{ id: 1, title: 'Main', organizationId: 'org-a' }, { id: 9, title: 'Foreign', organizationId: 'org-b' }],
    subscriptions: [{ id: 1, organizationId: 'org-a', planId: 'professional', status: 'active' }],
    subscription_plans: [{ id: 1, planId: 'professional', name: 'Professional', isActive: true, features: [], resourceLimits: {} }],
    user: [{ id: 'sam', workos_user_id: 'user_SAM', email: 'sam@one.test', username: 'sam', firstName: 'Sam', lastName: 'Rivers' }],
    projects: [{ id: 10, title: 'Spring', sub_organizationId: 1 }, { id: 90, title: 'Foreign', sub_organizationId: 9 }],
    project_settings: [{ id: 1, projectId: 10, timezone: 'America/Toronto' }],
    participants: [person('Ann'), person('Ben'), person('Cas')],
    project_participants: ['Ann', 'Ben', 'Cas'].map((name, index) => ({ id: 501 + index, projectId: 10, participantId: `p-${name}`, status: 'active' })),
    groups: [{ id: 20, projectId: 10, groupName: 'Red' }, { id: 21, projectId: 10, groupName: 'Blue' }],
    group_participants: [{ id: 1, groupId: 20, participantId: 501 }, { id: 2, groupId: 21, participantId: 502 }],
    instructors: [{ id: 51, firstName: 'Ida', lastName: 'Teacher', email: 'Ida@one.test', sub_organizationId: 1 }],
    project_instructors: [{ id: 1, projectId: 10, instructorId: 51 }],
    events: [session(101), session(102, { start: new Date('2027-01-05T15:00:00Z'), end: new Date('2027-01-05T17:00:00Z') }), session(190, { projectId: 90 })],
    event_groups: [{ id: 1, eventsId: 101, groupId: 20 }],
    event_attendees: [501, 502].map((enrolleeId, id) => ({ id, eventsId: 101, enrolleeId, attendance_status: 'scheduled' })),
  });
});

/** As a browser sends it: what is undefined isn't there */
async function send(name, body) {
  const { default: route } = await import(`../../src/pages/api/projects/${name}.js`);
  const { statusCode, body: answer } = await callRoute(route, 'POST', { orgContext: { organizationId: 'org-a', subOrganizationIds: [1], userId: 'user_SAM' }, body: JSON.parse(JSON.stringify(body)) });
  return [statusCode, statusCode < 400 ? answer : answer.details?.fields ?? answer.error ?? answer.message, answer];
}
const gotOne = () => mails.flatMap(({ to }) => to).sort();
/** Nothing of these is accepted, each says why, and no mail goes out */
async function refuses(name, body, wrong) {
  for (const [change, says] of wrong) {
    const [status, answer] = await send(name, { ...body, ...change });
    assert.deepEqual([status, answer], [400, says], JSON.stringify(change).slice(0, 100));
  }
  assert.deepEqual(mails, []);
}

// The sessions as the agenda holds them, with everything around the number
const inAgenda = (id, more) => ({ ...session(id), id, event_groups: [{ groupId: 20, groups: { id: 20, groupName: 'Red' } }], event_attendees: [{ id: 1 }], course: { id: 5, title: 'Course' }, extendedProps: { notes: 'Typed' }, ...more });
const AGENDA = [inAgenda(101), inAgenda(102)];

// ---------- the trainer schedule ----------

const PREVIEW = {
  action: 'preview', projectId: 10, projectTitle: 'Of the screen', events: AGENDA, dailyFocusData: { '2027-01-04': 'Safety first' }, includeEventSummaries: true,
  showLogo: true, showFocusOfDay: true, showTimezone: true, timezone: 'America/Toronto', language: 'en',
};
const MAIL = { ...PREVIEW, action: 'send', trainerEmails: ['ida@one.test'], ccEmails: [], bccEmails: [], customSubject: null, customTemplate: null, templateType: 'summary', includePdf: false };

test('the preview, as the window asks for it, and with nothing but the project and its sessions', async () => {
  const [status, { html, eventsLeftOut }] = await send('trainer-schedule', PREVIEW);
  assert.deepEqual([status, eventsLeftOut], [200, 0]);
  for (const words of ['Spring', 'Session 101', 'Session 102', 'Safety first']) assert.ok(html.includes(words), words);
  assert.ok(!html.includes('Of the screen'), 'the title that is kept here');
  const [, french] = await send('trainer-schedule', { ...PREVIEW, language: 'fr', showFocusOfDay: false });
  assert.ok(/lundi/i.test(french.html) && !french.html.includes('Safety first'));
  const [shortest, { html: usual }] = await send('trainer-schedule', { projectId: 10, events: [101] });
  assert.ok(shortest === 200 && usual.includes('Session 101') && !usual.includes('Session 102'));
  assert.ok(/monday/i.test(usual) && !/lundi/i.test(usual), 'in English, when no language is asked for');
  assert.deepEqual(mails, [], 'looking sends nothing');
});

test('a session that isn\'t saved yet, or not of this project, is left out and counted; the others are shown', async () => {
  for (const other of [{ id: 'temp-1767500000' }, { title: 'No number' }, null, 'x', { id: 190 }, { id: 2 ** 40 }]) {
    const [status, { html, eventsLeftOut }] = await send('trainer-schedule', { ...PREVIEW, events: [...AGENDA, other] });
    assert.deepEqual([status, eventsLeftOut, html.includes('Session 101')], [200, 1, true], JSON.stringify(other));
  }
  for (const events of [undefined, null, [], [{ id: 190 }], [{ id: 'temp-1' }]]) {
    assert.deepEqual((await send('trainer-schedule', { ...PREVIEW, events })).slice(0, 2), [400, 'No events to preview'], JSON.stringify(events));
  }
});

test('the schedule goes to the addresses that were typed, under the subject that was typed', async () => {
  assert.deepEqual((await send('trainer-schedule', MAIL))[1].recipientCount, 1);
  assert.deepEqual([mails[0].to, mails[0].subject, mails[0].cc, mails[0].bcc], [['ida@one.test'], 'Training Schedule - Spring', undefined, undefined]);
  await send('trainer-schedule', { ...MAIL, trainerEmails: ['Ida@One.test', 'ida@one.test'], ccEmails: ['copy@one.test'], bccEmails: ['hidden@one.test'], customSubject: '  Your week\n ' });
  assert.deepEqual([mails[1].to, mails[1].cc, mails[1].bcc, mails[1].subject], [['ida@one.test'], ['copy@one.test'], ['hidden@one.test'], 'Your week']);
  for (const customSubject of ['', '  ', undefined]) await send('trainer-schedule', { ...MAIL, customSubject });
  assert.deepEqual(mails.slice(2).map(({ subject }) => subject), Array(3).fill('Training Schedule - Spring'), 'never without a subject');
});

test('a schedule that can\'t be made or sent says why', async () => {
  await refuses('trainer-schedule', MAIL, [
    [{ projectId: undefined }, { projectId: 'The project\'s number is missing' }],
    [{ projectId: 'ten' }, { projectId: 'The project\'s number isn\'t a number' }],
    [{ action: 'print' }, { action: 'What to do isn\'t one of: preview, send' }],
    [{ events: '101' }, { events: 'The list of sessions can\'t be read' }],
    [{ events: Array(501).fill(101) }, { events: 'The list of sessions has more than 500 in it' }],
    [{ trainerEmails: undefined }, 'Nobody is named to send the schedule to'],
    [{ trainerEmails: [] }, 'Nobody is named to send the schedule to'],
    [{ trainerEmails: 'ida@one.test' }, { trainerEmails: 'The list of addresses can\'t be read' }],
    [{ trainerEmails: [{ email: 'ida@one.test' }] }, { trainerEmails: 'The list of addresses can\'t be read: an email address can\'t be read' }],
    [{ ccEmails: ['ida@'] }, 'Invalid email addresses: ida@'],
    [{ trainerEmails: Array.from({ length: 21 }, (_, i) => `a${i}@one.test`) }, 'A schedule can be sent to at most 20 addresses at once'],
    [{ language: 'de', includePdf: 'maybe' }, { language: 'The language isn\'t one of: en, fr', includePdf: 'Whether the PDF is attached isn\'t a yes or a no' }],
    [{ dailyFocusData: ['Safety'] }, { dailyFocusData: 'The focus of the days can\'t be read' }],
  ]);
  assert.equal((await send('trainer-schedule', { ...MAIL, projectId: 90 }))[0], 404);
});

// ---------- the invitations ----------

const GROUPS = { projectId: 10, groupIds: [20], events: AGENDA, projectTitle: 'Of the screen', dailyFocusData: { '2027-01-04': 'Safety first' }, onlyAssignedEvents: true, includeMeetingLink: true, customMeetingLink: null, timezone: 'America/Toronto' };
const textOf = (mail) => Buffer.from(mail.attachments.find(({ filename }) => filename.endsWith('.ics')).content, 'base64').toString('utf8').replace(/\r?\n /g, '');

test('invitations for a group, as the window sends them', async () => {
  const [status, { summary, eventsLeftOut }] = await send('send-calendar-invites', { ...GROUPS, events: [...AGENDA, { id: 'temp-1' }] });
  assert.deepEqual([status, summary.successCount, eventsLeftOut, [...new Set(gotOne())]], [200, 1, 1, ['ann@one.test']]);
  assert.match(textOf(mails[0]), /Safety first/);
  assert.match(textOf(mails[0]), /meet\.example\.test\/own/);
  // The session's own link is in it unless it is turned off; with another link, and with none
  mails = [];
  await send('send-calendar-invites', { ...GROUPS, includeMeetingLink: undefined });
  assert.match(textOf(mails[0]), /meet\.example\.test\/own/);
  mails = [];
  await send('send-calendar-invites', { ...GROUPS, customMeetingLink: 'https://meet.example.test/typed' });
  assert.match(textOf(mails[0]), /meet\.example\.test\/typed/);
  mails = [];
  await send('send-calendar-invites', { ...GROUPS, includeMeetingLink: false });
  assert.doesNotMatch(textOf(mails[0]), /meet\.example/);
});

test('invitations for the instructors alone: by the address that the project has', async () => {
  const [status] = await send('send-calendar-invites', { ...GROUPS, groupIds: [], instructorEmails: [' IDA@one.test', 'somebody@else.test'] });
  assert.deepEqual([status, [...new Set(gotOne())]], [200, ['ida@one.test']]);
});

test('invitations that can\'t be made say why', async () => {
  const nobody = 'Missing required fields: at least one of groupIds or instructorEmails must be provided';
  await refuses('send-calendar-invites', GROUPS, [
    [{ projectId: null }, { projectId: 'The project\'s number is missing' }],
    [{ groupIds: [] }, nobody], [{ groupIds: null }, nobody], [{ groupIds: undefined }, nobody],
    [{ groupIds: ['Red'] }, { groupIds: 'The list of groups can\'t be read: a group\'s number isn\'t a number' }],
    [{ groupIds: [], instructorEmails: [51] }, { instructorEmails: 'The list of instructors can\'t be read: an email address can\'t be read' }],
    [{ events: [] }, 'No events to send invites for'],
    [{ customMeetingLink: 'javascript:alert(1)' }, 'The meeting link must be a web address starting with http or https'],
    [{ customMeetingLink: { href: 'x' } }, { customMeetingLink: 'The meeting link can\'t be read' }],
  ]);
  assert.equal((await send('send-calendar-invites', { ...GROUPS, projectId: 90 }))[0], 404);
});

const CHOSEN = { projectId: 10, eventId: 101, projectTitle: 'Of the screen', includeMeetingLink: true, participantIds: ['p-Ben'] };
test('invitations from the card of a session go to those who were chosen, and without a list to everybody of it', async () => {
  assert.equal((await send('send-calendar-invites-batch', CHOSEN))[0], 200);
  assert.deepEqual(gotOne(), ['ben@one.test']);
  mails = [];
  assert.equal((await send('send-calendar-invites-batch', { ...CHOSEN, projectId: undefined, participantIds: undefined }))[0], 200);
  assert.deepEqual(gotOne(), ['ann@one.test', 'ben@one.test']);
  mails = [];
  // An empty list is nobody, and not everybody. The window can't send one: its button is off then
  await refuses('send-calendar-invites-batch', CHOSEN, [
    [{ participantIds: [] }, 'Nobody was chosen'], [{ participantIds: null }, 'Nobody was chosen'],
    [{ eventId: undefined }, { eventId: 'The session\'s number is missing' }],
    [{ eventId: 'temp-1' }, { eventId: 'The session\'s number isn\'t a number' }],
    [{ participantIds: 'p-Ben' }, { participantIds: 'The list of people can\'t be read' }],
    [{ participantIds: [{ id: 'p-Ben' }] }, { participantIds: 'The list of people can\'t be read: a person\'s number can\'t be read' }],
    [{ participantIds: ['p-Cas'] }, 'No valid participants found to send invites to'], // not at this session
  ]);
  assert.equal((await send('send-calendar-invites-batch', { ...CHOSEN, projectId: undefined, eventId: 190 }))[0], 404);
});

const ONE = { projectId: 10, eventId: 101, participantEmail: 'ann@one.test', participantFirstName: 'Of', participantLastName: 'the screen', projectTitle: 'Of the screen', includeMeetingLink: true };
test('one invitation, as the person\'s window and the session\'s card send it', async () => {
  for (const participantEmail of ['ann@one.test', 'Ida@one.test']) assert.equal((await send('send-single-calendar-invite', { ...ONE, participantEmail }))[0], 200, participantEmail);
  assert.deepEqual(gotOne(), ['ann@one.test', 'ida@one.test']);
  assert.ok(!JSON.stringify(mails).includes('the screen'), 'the name and the title that are kept here');
  mails = [];
  const noAddress = 'Invalid email address. Please ensure a valid email is configured.';
  await refuses('send-single-calendar-invite', ONE, [
    [{ projectId: undefined, eventId: undefined }, { projectId: 'The project\'s number is missing', eventId: 'The session\'s number is missing' }],
    [{ participantEmail: undefined }, noAddress], [{ participantEmail: '' }, noAddress], [{ participantEmail: 'ann@' }, noAddress],
    [{ participantEmail: ['ann@one.test'] }, { participantEmail: 'The email address can\'t be read' }],
    [{ participantEmail: 'somebody@else.test' }, 'This person is not a participant or an instructor of this project.'],
  ]);
});
