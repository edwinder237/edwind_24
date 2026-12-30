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
    assert.match(source, /enforceResourceLimit\(req\.orgContext\.organizationId, RESOURCES\.EMAILS_PER_MONTH/, `${name} should count the send limit for the signed-in organization`);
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

test('the schedule PDF is built by a page that runs no script and loads nothing', () => {
  const source = read('trainer-schedule.js');
  assert.match(source, /await lockDownPdfPage\(page\);/);
  assert.ok(source.indexOf('lockDownPdfPage(page)') < source.indexOf('page.setContent('), 'the page is locked down before it gets its content');
  assert.ok(!/networkidle/.test(source), 'the page must not wait for the network');
  assert.match(source, /buildTrainerScheduleHtml\(/);
});

test('answers do not carry internal error text', () => {
  for (const name of ROUTES) {
    const source = read(name);
    assert.ok(!/error: error\.message/.test(source), `${name} must not send error.message`);
  }
  const schedule = read('trainer-schedule.js');
  assert.ok(!/error\.message/.test(schedule));
});
