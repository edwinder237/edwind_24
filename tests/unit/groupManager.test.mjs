// Run with: node --test tests/unit/groupManager.test.mjs
// The group manager (project page, Groups tab, "Manage Group"): who can still be added, and which
// id goes to the add and remove routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('../helpers/routeLoader.mjs', import.meta.url);
const { enrolmentIdOf, unassignedParticipants } = await import('../../src/sections/apps/project-manager/Poject-page/Groups/groupMembers.js');
const root = new URL('../../src/sections/apps/project-manager/Poject-page/Groups/', import.meta.url);

// A group member as the agenda answer gives it: the membership, the enrolment, the person
const member = (membershipId, enrolmentId, personId) => ({ id: membershipId, participant: { id: enrolmentId, participantId: personId, participant: { id: personId, firstName: 'Made', lastName: `Up ${personId}` } } });
const person = (enrolmentId, personId) => ({ id: personId, firstName: 'Made', lastName: `Up ${personId}`, projectParticipantId: enrolmentId });

test('a member is known by their enrolment in the project, never by the membership or the person', () => {
  assert.equal(enrolmentIdOf(member(900, 40, 'p-1')), 40);
  // A plain membership row carries the enrolment id itself
  assert.equal(enrolmentIdOf({ id: 900, participantId: 41 }), 41);
  assert.equal(enrolmentIdOf({ id: 900, participant: { id: 'p-1', firstName: 'Made' } }), null);
  for (const nothing of [null, undefined, {}]) assert.equal(enrolmentIdOf(nothing), null);
});

test('only people in no group can be added', () => {
  const groups = [{ id: 1, participants: [member(900, 40, 'p-0'), member(901, 42, 'p-2')] }, { id: 2, participants: [member(902, 43, 'p-3')] }, { id: 3 }, null];
  const people = [person(40, 'p-0'), person(41, 'p-1'), person(42, 'p-2'), person(43, 'p-3'), person(44, 'p-4')];
  assert.deepEqual(unassignedParticipants(groups, people).map(p => p.id), ['p-1', 'p-4']);
  assert.deepEqual(unassignedParticipants([], people).length, 5);
  assert.deepEqual(unassignedParticipants(undefined, undefined), []);
});

test('the manager sends the enrolment id, and add and remove reach their own routes', () => {
  const slider = readFileSync(new URL('ManageGroupSlider.js', root), 'utf8');
  assert.match(slider, /handleRemoveParticipant\(enrolmentIdOf\(groupParticipant\)\)/);
  assert.match(slider, /onUpdateGroup\(selectedGroupData\.id, 'add', projectParticipantId\)/);
  assert.match(slider, /onUpdateGroup\(selectedGroupData\.id, 'remove', projectParticipantId\)/);
  assert.doesNotMatch(slider, /\.participantId\b/);
  const page = readFileSync(new URL('index.js', root), 'utf8');
  assert.match(page, /onUpdateGroup=\{handleGroupMember\}/);
  assert.match(page, /action === 'remove'\s*\?\s*handleCRUD\.handleRemoveParticipantFromGroup\(groupId, enrolmentId\)\s*:\s*handleCRUD\.handleAddParticipantToGroup\(groupId, enrolmentId\)/);
});
