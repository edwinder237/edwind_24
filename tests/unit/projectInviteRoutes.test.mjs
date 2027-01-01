// Run with: node --test tests/unit/projectInviteRoutes.test.mjs
//
// Reads the source tree (no code is run) to check how the invitation and
// schedule routes find their records and what they take from the request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = name => readFileSync(`${root}src/pages/api/projects/${name}`, 'utf8');

const ROUTES = ['send-calendar-invites-batch.js', 'send-calendar-invites.js', 'send-single-calendar-invite.js', 'trainer-schedule.js'];

test('projects and events are looked up inside the signed-in organization', () => {
  for (const name of ROUTES) {
    const source = read(name);
    assert.match(source, /findOwn(Project|Event)\(/, `${name} should use the shared lookup`);
    assert.ok(!/prisma\.(projects|events)\.(findUnique|findFirst|findMany)\(/.test(source), `${name} must not look up a project or event by id alone`);
    assert.ok(!/parseInt\(/.test(source), `${name} must not turn request values into ids itself`);
  }
});

test('nothing reads identity from a cookie, and the limit is counted for the signed-in organization', () => {
  for (const name of ROUTES) {
    const source = read(name);
    assert.ok(!/req\.cookies/.test(source), `${name} must not read cookies`);
    assert.match(source, /await reserveEmailSend\(\{\s*action: '[a-z_]+',\s*organizationId: req\.orgContext\.organizationId,/, `${name} should count the send limit for the signed-in organization`);
    assert.ok(!/getOrgIdFromProject/.test(source), `${name} must not take the organization from a project id`);
  }
});

test('titles and templates are not taken from the request', () => {
  for (const name of ROUTES) {
    const source = read(name);
    assert.ok(!/customTemplate|templateType/.test(source), `${name} must not accept a template`);
    assert.ok(!/projectTitle\b[^;\n]*req\.body|\{[^}]*\bprojectTitle\b[^}]*\}\s*=\s*req\.body/.test(source), `${name} must not take the project title from the request`);
    assert.ok(!/participantFirstName|participantLastName/.test(source), `${name} must not take a recipient's name from the request`);
  }
});

test('the single invitation goes to a person found in the project records', () => {
  const source = read('send-single-calendar-invite.js');
  assert.match(source, /findInviteRecipient\(/);
  assert.match(source, /email: cleanedEmail/);
  assert.match(source, /const cleanedEmail = cleanEmail\(recipient\.email\)/);
});

test('the events of a group invitation and of a schedule are read from the database', () => {
  for (const name of ['send-calendar-invites.js', 'trainer-schedule.js']) {
    const source = read(name);
    assert.match(source, /eventIdsFrom\(req\.body\.events\)/, `${name} should take only ids from the request`);
    assert.match(source, /findProjectEvents\(/, `${name} should read the events itself`);
    assert.ok(!/const \{[^}]*\bevents\b[^}]*\} = req\.body/.test(source), `${name} must not use event objects from the request`);
  }
});

test('the schedule PDF is made without a browser and loads nothing from an address', () => {
  const source = read('trainer-schedule.js');
  assert.ok(!/puppeteer|setContent|newPage/.test(source), 'no browser');
  assert.match(source, /makeSchedulePdf\(/);
  assert.match(source, /buildTrainerScheduleHtml\(/);
  const pdf = readFileSync(`${root}src/lib/projects/trainerSchedulePdf.js`, 'utf8');
  assert.ok(!/\bfetch\(|https?:\/\//.test(pdf), 'the PDF module fetches nothing and names no address');
  assert.match(pdf, /const PLACEABLE_IMAGE = \/\^data:image/, 'only an image given as data is placed');
});

test('answers do not carry internal error text', () => {
  for (const name of ROUTES) {
    const source = read(name);
    assert.ok(!/error: error\.message/.test(source), `${name} must not send error.message`);
  }
  const schedule = read('trainer-schedule.js');
  assert.ok(!/error\.message/.test(schedule));
});

test('linked people, groups and instructors are filtered to the project and the organization', () => {
  for (const name of ROUTES) {
    const source = read(name);
    assert.match(source, /projectLinks\(\{/, `${name} should build its includes with projectLinks`);
    assert.ok(!/event_attendees: \{/.test(source), `${name} must not write its own attendee include`);
    assert.ok(!/event_groups: \{/.test(source), `${name} must not write its own group include`);
    assert.ok(!/event_instructors: \{/.test(source), `${name} must not write its own instructor include`);
    assert.ok(!/participants: \{\s*include/.test(source), `${name} must not write its own group member include`);
    assert.ok(!/instructor: true/.test(source), `${name} must not include instructors without a filter`);
  }
  assert.match(read('trainer-schedule.js'), /event_attendees: links\.namesOfIndividuals/, 'the schedule shows only these, so it reads only these');
  assert.match(read('send-single-calendar-invite.js'), /findInviteRecipient\(\{\s*db: req\.db,\s*orgContext: req\.orgContext,/);
});

test('every route reserves its emails and checks the limit in one step, before sending, and corrects the row afterwards', () => {
  const SENDS = {
    'send-calendar-invites-batch.js': 'sendWithRetry({',
    'send-calendar-invites.js': 'sendWithRetry({',
    'send-single-calendar-invite.js': 'await sendCalendarInvite({',
    'trainer-schedule.js': 'await sendWithRetry(emailConfig)'
  };
  for (const name of ROUTES) {
    const source = read(name);
    const reserve = source.indexOf('const reservation = await reserveEmailSend({');
    const send = source.indexOf(SENDS[name]);
    const finish = source.search(/await finishEmailUsage\(\{ id: usage\.id,/);
    assert.ok(reserve > 0 && send > reserve, `${name}: the emails are reserved before anything is sent`);
    assert.ok(finish > send, `${name}: the row is corrected after sending`);
    const block = source.slice(reserve, send);
    assert.match(block, /organizationId: req\.orgContext\.organizationId,/, `${name}: the signed-in organization`);
    assert.match(block, /emails: (1|attendeesToSend\.filter\(attendee => isValidEmail\(attendee\.enrollee\?\.participant\?\.email\)\)\.length|totalEmailsToSend|totalRecipients)\n/, `${name}: the number of messages really about to be sent`);
    assert.match(block, /if \(!reservation\.allowed\) return res\.status\(reservation\.status\)\.json\(reservation\.body\);\n\s*const usage = reservation\.usage;/, `${name}: no send when the reservation is refused`);
    assert.ok(!/enforceResourceLimit\(|startEmailUsage\(/.test(source), `${name} must not check the limit and write the row in two steps`);
    assert.ok(!/\blogUsage\(/.test(source), `${name} must not use the fire-and-forget usage row`);
    assert.ok(!/\blogEmail\(|\blogEmailBatch\(/.test(source), `${name} must not use the fire-and-forget email log`);
  }
  assert.match(read('trainer-schedule.js'), /emailsSent: successCount > 0 \? totalRecipients : 0 \}\);/);
  assert.match(read('trainer-schedule.js'), /const totalRecipients = new Set\(\[\.\.\.to\.valid, \.\.\.cc\.valid, \.\.\.bcc\.valid\]\)\.size;/);
  assert.match(read('send-single-calendar-invite.js'), /emailsSent: result\.success \? 1 : 0 \}\);/);
  for (const name of ['send-calendar-invites-batch.js', 'send-calendar-invites.js', 'send-single-calendar-invite.js']) {
    assert.match(read(name), /await (logEmailsNow\(|emailLog\.written\(\))/, `${name} should wait for the email log`);
  }
});

test('subject lines are one line', () => {
  for (const name of ['send-calendar-invites-batch.js', 'send-calendar-invites.js', 'send-single-calendar-invite.js']) {
    const source = read(name);
    const subjects = source.match(/subject: .*/g) || [];
    assert.ok(subjects.length > 0);
    // Every invitation, and what the email log says of it, starts with the same words
    for (const line of subjects) assert.match(line, /subject: oneLine\(`Training Session: /, `${name}: ${line}`);
  }
  const shared = readFileSync(`${root}src/lib/email/index.js`, 'utf8');
  assert.match(shared, /subject: oneLine\(`Training Session: \$\{event\.title\} \| \$\{projectTitle\}`\),/);
  assert.match(read('trainer-schedule.js'), /customSubject\.replace\(\/\[\\r\\n\]\+\/g, ' '\)/);
});

test('the PDF has one time budget for fetching, redrawing and drawing, and the email goes out without it past it', () => {
  const source = read('trainer-schedule.js');
  assert.match(source, /const started = Date\.now\(\);/);
  assert.match(source, /await makeSchedulePdf\(\{ params: pdfParams, logoData \}, \{ budgetMs: Math\.max\(500, PDF_BUDGET_MS - \(Date\.now\(\) - started\)\) \}\)/);
});
