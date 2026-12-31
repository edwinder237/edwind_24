// Run with: node --test tests/unit/clickedParticipant.test.mjs
// Agenda > an event > a person's name: the person panel opens with that person's enrolment and
// details, found in the project's own list. An attendee entry's own id is the attendance record's,
// never the enrolment's (issue #230). Made-up data; attendance ids differ from enrolment ids.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('../helpers/routeLoader.mjs', import.meta.url);
const folder = new URL('../../src/sections/apps/project-manager/Poject-page/Agenda-tab/features/participants/', import.meta.url);
const { clickedParticipant } = await import(new URL('clickedParticipant.js', folder).href);

const person = (id, firstName) => ({ id, firstName, lastName: 'Made-up', email: `${firstName.toLowerCase()}@example.test`, participantStatus: 'active', tag: 'Day shift', role: { id: 61, title: 'Operator' } });
// The project's enrolments, as the agenda sends them
const PROJECT = [
  { id: 1400, participant: person('6f1c2d4e-0000-4000-8000-000000000000', 'Alex') },
  { id: 1401, participant: person('6f1c2d4e-0000-4000-8000-000000000001', 'Blair') },
  { id: 1967, participant: person('6f1c2d4e-0000-4000-8000-000000001967', 'Someone') } // an enrolment whose number is another attendee's record id
];
// Blair's attendee entry, as the event details build it: its id is the attendance record's
const entry = { id: 1967, enrolleeId: 1401, attendance_status: 'present', participant: { id: PROJECT[1].participant.id, firstName: 'Blair', lastName: 'Made-up', role: { title: 'Operator' } } };

test('an attendee entry opens its own person, by the enrolment, not by the attendance record', () => {
  const shown = clickedParticipant(entry, PROJECT);
  assert.equal(shown.projectParticipantId, 1401, 'the enrolment, not the attendance record 1967');
  assert.equal(shown.id, PROJECT[1].participant.id);
  assert.deepEqual([shown.firstName, shown.email, shown.participantStatus], ['Blair', 'blair@example.test', 'active'], 'details from the project list, email included');
});

test('the same person whichever record the click hands over', () => {
  const expected = clickedParticipant(entry, PROJECT);
  // the person alone, the enrolment, the older attendee entry with the person's id as participantId
  for (const clicked of [entry.participant, PROJECT[1], { ...entry, participantId: PROJECT[1].participant.id }, { id: 1967, participant: entry.participant }]) {
    assert.deepEqual(clickedParticipant(clicked, PROJECT), expected, JSON.stringify(clicked).slice(0, 80));
  }
});

test('nobody found: no panel', () => {
  for (const clicked of [null, {}, { id: 1967 }, { id: 1967, enrolleeId: 9999, participant: { id: 'unknown-person' } }, { id: 'unknown-person' }]) {
    assert.equal(clickedParticipant(clicked, PROJECT), null, JSON.stringify(clicked));
  }
  assert.equal(clickedParticipant(entry, undefined), null);
});

test('the list hands over the whole entry, and the panel opens only for a person found', () => {
  const list = readFileSync(new URL('components/ParticipantList.js', folder), 'utf8');
  assert.match(list, /onClick=\{\(\) => onParticipantClick\(eventParticipant\)\}/);
  const attendees = readFileSync(new URL('components/Attendees.js', folder), 'utf8');
  assert.match(attendees, /const person = clickedParticipant\(clicked, singleProject\.participants\);\s*if \(!person\) \{[^}]*return;\s*\}\s*setSelectedParticipant\(person\);/);
  assert.doesNotMatch(attendees, /projectParticipantId = participant\.(id|participantId)/);
});
