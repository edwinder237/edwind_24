// Run with: node --test tests/unit/emailRoutes.test.mjs
//
// Reads the source tree (no code is run) to check how the email routes and
// their templates find their records and what they take from the request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = path => readFileSync(`${root}${path}`, 'utf8');
const routes = readdirSync(`${root}src/pages/api/email`).filter(name => name.endsWith('.js'));

test('the email routes are the three the screens call', () => {
  assert.deepEqual(routes.sort(), ['send-credentials-batch.js', 'send-module-link.js', 'send-survey-batch.js']);
  assert.ok(!existsSync(`${root}src/pages/api/email/send-credentials.js`));
  assert.ok(!existsSync(`${root}src/pages/api/email/send-event-access.js`));
});

test('recipients and records come from the signed-in organization', () => {
  for (const name of routes) {
    const source = read(`src/pages/api/email/${name}`);
    assert.match(source, /loadBatchEmailContext\(|findOwnEvent\(/, `${name} should use the shared lookups`);
    assert.ok(!/prisma\.(events|projects|participants|organizations|project_instructors)\./.test(source), `${name} must not read these tables itself`);
    assert.ok(!/req\.cookies/.test(source), `${name} must not read cookies`);
    assert.ok(!/getOrgIdFromUser|getOrgIdFromProject/.test(source), `${name} must take the organization from the request context`);
    assert.match(source, /enforceResourceLimit\(req\.orgContext\.organizationId|const orgId = req\.orgContext\.organizationId;/, `${name} should count the send limit for the signed-in organization`);
    const start = source.indexOf('await startEmailUsage({');
    const send = source.search(/await send(Credentials|Survey|ModuleLink)\(\{/);
    const finish = source.indexOf('await finishEmailUsage({ id: usage.id,');
    assert.ok(start > source.indexOf('enforceResourceLimit('), `${name}: the usage row is written after the limit check`);
    assert.ok(send > start, `${name}: the usage row is written before anything is sent`);
    assert.ok(finish > send, `${name}: the usage row is corrected after sending`);
    assert.match(source.slice(start, send), /return res\.status\(503\)\.json\(\{ success: false, message: 'Emails cannot be sent right now\. Please try again in a moment\.' \}\);/, `${name}: no send when the row cannot be written`);
    assert.match(source, /await logEmailsNow\(/, `${name} should wait for the email log`);
    assert.ok(!/\blogUsage\(|\blogEmailBatch\(|\blogEmail\(/.test(source), `${name} must not use the fire-and-forget logs`);
    assert.ok(!/parseInt\(/.test(source), `${name} must not turn request values into ids itself`);
  }
});

test('addresses and credentials are not taken from the request', () => {
  for (const name of routes) {
    const source = read(`src/pages/api/email/${name}`);
    assert.ok(!/participant\.participant\b/.test(source), `${name} must not use a person's details from the request`);
    assert.ok(!/providedInstructorEmail|instructorEmail: req\.body|req\.body\.instructorEmail/.test(source), `${name} must not take a reply address from the request`);
    assert.ok(!/error: emailError\.message/.test(source), `${name} must not send internal error text`);
  }
});

test('the module link goes only to attendees enrolled in the event\'s project', () => {
  const source = read('src/pages/api/email/send-module-link.js');
  assert.match(source, /event_attendees: projectLinks\(\{ projectId, orgContext: req\.orgContext \}\)\.eventAttendees/);
  assert.ok(!/event_attendees: \{/.test(source));
});

test('subjects of these emails are one line', () => {
  const shared = read('src/lib/email/index.js');
  for (const subject of ['Your CRM 360 Access Credentials', 'Satisfaction Survey', 'Module Content']) {
    assert.match(shared, new RegExp(`subject: oneLine\\(\`${subject}`), subject);
  }
});

test('headers and logs use the person\'s own id, never an id from the request', () => {
  for (const name of ['send-credentials-batch.js', 'send-survey-batch.js']) {
    const source = read(`src/pages/api/email/${name}`);
    assert.match(source, /participant: \{\s*id: person\.id,/, `${name}: the id that reaches the email headers`);
    assert.ok(!/id: rowId,/.test(source), `${name}: the row id must not reach the email`);
    assert.match(source, /participantId: r\.personId \? String\(r\.personId\) : null,/, `${name}: the id written to the email log`);
    const pushes = (source.match(/emailResults\.push\(\{/g) || []).length;
    const tracked = (source.match(/personIds\.push\(person\.id\);\n\s*emailResults\.push\(\{/g) || []).length;
    assert.ok(pushes > 0 && pushes === tracked, `${name}: every result is paired with its person`);
  }
  const recipients = read('src/lib/projects/emailRecipients.js');
  assert.match(recipients, /const rowId = toRecordId\(item\.id\);\s*if \(rowId\) rowIds\.set\(/);
});

test('values placed in email headers are cleaned in the helper itself', () => {
  const helpers = read('src/lib/email/helpers.js');
  assert.match(helpers, /return `\$\{headerToken\(prefix\)\}-\$\{headerToken\(id\)\}-\$\{timestamp\}-\$\{random\}@/);
});

test('a module-link send that throws is recorded as failed', () => {
  const source = read('src/pages/api/email/send-module-link.js');
  assert.match(source, /try \{\s*result = await sendModuleLink\(\{[\s\S]*?\}\);\s*\} catch \(sendError\) \{\s*result = \{ success: false, error: \{ message: 'Email service error' \} \};\s*\}/);
  assert.ok(source.indexOf('} catch (sendError)') < source.indexOf('await finishEmailUsage('), 'the usage row is corrected after a failed send too');
});

test('links from the sender must be web addresses', () => {
  assert.match(read('src/pages/api/email/send-survey-batch.js'), /const surveyUrl = safeHttpUrl\(req\.body\.surveyUrl\);/);
  assert.match(read('src/pages/api/email/send-module-link.js'), /const moduleUrl = safeHttpUrl\(req\.body\.moduleUrl\);/);
});

test('the three templates escape every value they insert', () => {
  const COMPUTED = ['hiddenContent', 'credentialsHtml'];
  for (const name of ['credentials.js', 'survey.js', 'moduleLink.js']) {
    const source = read(`src/lib/email/templates/${name}`);
    assert.match(source, /import \{ escapeHtml, safeHttpUrl \} from '\.\.\/safeHtml\.js';/);
    const plain = [...source.matchAll(/\$\{\s*([A-Za-z_$][\w$.?[\]'"]*)\s*\}/g)]
      .map(match => match[1])
      // the two interpolations inside the argument of createHiddenUniqueContent are escaped by that helper
      .filter(value => !COMPUTED.includes(value));
    const insideHiddenArgument = [...source.matchAll(/createHiddenUniqueContent\(`([^`]*)`\)/g)].flatMap(match => [...match[1].matchAll(/\$\{\s*([\w.]+)\s*\}/g)].map(inner => inner[1]));
    const unescaped = plain.filter(value => !insideHiddenArgument.includes(value));
    assert.deepEqual(unescaped, [], `${name} inserts without escaping: ${unescaped.join(', ')}`);
    assert.ok(!/(href|src)="\$\{(?!escapeHtml\()/.test(source), `${name} must escape what goes into href and src`);
  }
});

test('the hidden block in each email is escaped too', () => {
  const helpers = read('src/lib/email/helpers.js');
  const start = helpers.indexOf('export function createHiddenUniqueContent');
  const body = helpers.slice(start, helpers.indexOf('\n}\n', start));
  assert.match(body, /context = String\(context \?\? ''\)\.replace\(\/\[&<>"'\]\/g/);
});
