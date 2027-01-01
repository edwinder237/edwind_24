// Run with: node --test tests/unit/newParticipantNote.test.mjs
// Adding a person to a project: the note typed in the form is saved as the person's note.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder'; // read when the subscription service loads; nothing is sent
register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);

async function add(participant) {
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Project A', sub_organizationId: 1, trainingRecipientId: 7 }],
    training_recipients: [{ id: 7, name: 'Recipient A', sub_organizationId: 1 }],
    participants: [{ id: 'known', firstName: 'Known', lastName: 'Person', email: 'known@example.test', sub_organization: 1, notes: 'first note' }],
    project_participants: []
  });
  const route = (await import('../../src/pages/api/projects/db-create-project_participant.js')).default;
  const orgContext = { organizationId: 'org-a', subOrganizationIds: [1], isAdmin: true, permissions: [] };
  const answer = await callRoute(route, 'POST', { body: { projectId: 10, newParticipant: { participant: { firstName: 'New', lastName: 'Person', email: 'new@example.test', ...participant }, group: '' } }, orgContext });
  return { ...answer, saved: store.tables.participants.find((row) => row.email === (participant.email ?? 'new@example.test')) };
}

test('the typed note is saved as the note of a new person', async () => {
  const { statusCode, body, saved } = await add({ notes: 'typed when adding' });
  assert.equal(statusCode, 200);
  assert.equal(saved.notes, 'typed when adding');
  assert.equal(body.participant.notes, 'typed when adding');
  assert.deepEqual(saved.profilePrefs, {});
});

test('without a note, none is saved', async () => {
  for (const notes of [undefined, null, '']) assert.equal((await add({ notes })).saved.notes ?? null, null);
});

test('a note that is not a text of a sensible length is refused, and nobody is added', async () => {
  for (const notes of [{ set: 'x' }, 5, ['x'], 'x'.repeat(5001)]) {
    const { statusCode, saved } = await add({ notes });
    assert.equal(statusCode, 400);
    assert.equal(saved, undefined);
  }
});

test('the note of a person who is already known stays', async () => {
  const { statusCode, saved } = await add({ email: 'known@example.test', notes: 'another note' });
  assert.equal(statusCode, 200);
  assert.equal(saved.notes, 'first note');
});

test('the form sends the note as the note, in both places where it adds a person', () => {
  const form = readFileSync(new URL('../../src/sections/apps/project-manager/Poject-page/Participants/components/ParticipantsTable/AddParticipantOptionsDialog.js', import.meta.url), 'utf8');
  assert.equal(form.match(/notes: (warningData\.)?values\.notes$/gm)?.length, 2);
  assert.doesNotMatch(form, /profilePrefs: .*notes/);
});
