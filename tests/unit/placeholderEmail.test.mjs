// Run with: node --test tests/unit/placeholderEmail.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { placeholderEmail, isPlaceholderEmail, knownEmail } from '../../src/utils/placeholderEmail.js';
import { cleanEmail, isValidEmail, validateRecipients } from '../../src/lib/email/validators.js';
import { loadBatchEmailContext } from '../../src/lib/projects/emailRecipients.js';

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
      organizations: { findUnique: async () => null }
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
    `${PM}Poject-page/Agenda-tab/features/scheduling/components/ScheduleExport.js`, `${PM}Poject-page/Agenda-tab/features/events/components/DraggableEventCard.js`
  ]) {
    const code = readFileSync(file, 'utf8');
    assert.match(code, /knownEmail\(/, file);
    assert.doesNotMatch(code, /\{(option|instructor|value|\w+\.instructor)\.email( \|\||\})/, file);
  }
});
