// Run with: node --test tests/unit/placeholderEmail.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { placeholderEmail, isPlaceholderEmail, knownEmail } from '../../src/utils/placeholderEmail.js';
import { cleanEmail, isValidEmail, validateRecipients } from '../../src/lib/email/validators.js';
import { loadBatchEmailContext } from '../../src/lib/projects/emailRecipients.js';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
for (const name of ['STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made_up';
// A cache of the app cleans up on a timer, which would keep this file running after its last test
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };
let store;
useAsSharedClient(() => store);

test('every trainer added by name only gets an address of their own', () => {
  const made = Array.from({ length: 500 }, () => placeholderEmail());
  assert.equal(new Set(made).size, made.length);
  assert.ok(made.every((address) => /^[a-z0-9-]+@no-email\.invalid$/.test(address)));
});

test('nothing is sent to a made-up address, and it is shown as no email', () => {
  for (const address of [placeholderEmail(), ` ${placeholderEmail().toUpperCase()} `, 'ana.diaz@example.com']) {
    assert.deepEqual([isPlaceholderEmail(address), knownEmail(address), isValidEmail(address), cleanEmail(address)], [true, '', false, null]);
    assert.equal(validateRecipients([{ email: address }]).valid.length, 0);
  }
});

test('real addresses are kept, also those that look alike', () => {
  for (const address of ['ana@example.test', 'ana@invalid.org', 'ana@myexample.com', 'invalid@company.org']) {
    assert.deepEqual([isPlaceholderEmail(address), knownEmail(address), isValidEmail(address)], [false, address, true]);
  }
  assert.deepEqual([knownEmail(null), knownEmail(undefined), isPlaceholderEmail(null)], ['', '', false]);
});

test('a made-up address is not used as the reply address, the trainer\'s name is', async () => {
  const contextFor = (email) => loadBatchEmailContext({
    db: {
      projects: { findFirst: async () => ({ id: 1, title: 'P', sub_organizationId: 1, project_instructors: [{ instructorType: 'main', instructor: { email, firstName: 'Ana', lastName: 'Diaz' } }] }) },
      participants: { findMany: async () => [] },
      $raw: { organizations: { findUnique: async () => null } }
    },
    orgContext: { organizationId: 'o', subOrganizationIds: [1] },
    body: { participants: ['p1'], projectId: 1 }
  });
  assert.deepEqual((await contextFor(placeholderEmail())).instructor, { email: null, name: 'Ana Diaz' });
  assert.deepEqual((await contextFor('ana@example.test')).instructor, { email: 'ana@example.test', name: 'Ana Diaz' });
});

test('the screens that show a trainer\'s address use the address people know', () => {
  const PM = 'src/sections/apps/project-manager/';
  for (const file of [
    'src/pages/project-manager/my-team.js', 'src/pages/project-manager/resources/instructors.js', `${PM}projects-list/InstructorPicker.js`,
    `${PM}Poject-page/Settings-tab/components/ProjectInstructors.js`, 'src/sections/apps/courses/components/settings/InstructorSettings.js',
    `${PM}Poject-page/Agenda-tab/features/scheduling/components/ScheduleExport.js`, `${PM}Poject-page/Agenda-tab/features/events/components/DraggableEventCard.js`,
    `${PM}Poject-page/Agenda-tab/features/events/dialogs/EditEventDialog.js`
  ]) {
    const code = readFileSync(file, 'utf8');
    assert.match(code, /knownEmail\(/, file);
    assert.doesNotMatch(code, /\{(option|instructor|value|\w+\.instructor)\.email( \|\||\})/, file);
  }
});

test('an invitation that cannot be sent to a trainer names them without the made-up address', async () => {
  const { default: route } = await import('../../src/pages/api/projects/send-calendar-invites.js');
  const tables = twoOrganizations();
  const address = placeholderEmail();
  tables.instructors.find((row) => row.id === 1501).email = address;
  store = createSchemaDb(tables);
  const res = makeRes();
  await route.POST({ method: 'POST', url: '/', query: {}, body: { projectId: 1301, groupIds: [], instructorEmails: [address], events: [{ id: 1951 }] }, orgContext: structuredClone(OWN_CONTEXT), headers: {}, cookies: {} }, res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body.invalidEmails, [{ name: 'Own instructor 1501', email: '(no email)', groupName: null, type: 'instructor' }]);
  assert.ok(!JSON.stringify(res.body).includes('.invalid'));
});

test('a trainer added by name only is saved with a made-up address of their own', () => {
  assert.match(readFileSync('src/sections/apps/project-manager/projects-list/InstructorPicker.js', 'utf8'), /createInstructor', \{\s+firstName,\s+lastName,\s+email: placeholderEmail\(\)\s+\}/);
});
