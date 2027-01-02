// Run with: node --test tests/unit/zoneNameOfTheDay.test.mjs
// The short name of a time zone beside a session's hour is the one of the session's own day: EST in January, EDT in
// July, whatever today is. The card and the window of a new session are the real ones, the server a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

process.env.TZ = 'America/Toronto'; // the clock of a project whose settings aren't read yet
const { drawInApp, load, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');
globalThis.fetch = async () => Response.json([]);

const AGENDA = 'sections/apps/project-manager/Poject-page/Agenda-tab/features/events';
// Two zones whose rules haven't changed for years: devices with older tables agree on them
const DAYS = [
  ['January', '2027-01-12T15:00:00.000Z', 'EST', 'AST', '10:00 AM', '11:00 AM'],
  ['July', '2027-07-13T14:00:00.000Z', 'EDT', 'ADT', '10:00 AM', '11:00 AM']
];

for (const [month, start, toronto, halifax, here, there] of DAYS) {
  test(`a session in ${month}: its card and the window of a new one that day`, async (t) => {
    const project = { id: 1, title: 'Made up', project_settings: { timezone: 'America/Toronto' } };
    await t.test('card', async (each) => {
      const event = { id: 1, title: 'Made up', start, end: start, timezone: 'America/Halifax', eventType: 'other' };
      await drawInApp(each, `${AGENDA}/components/DraggableEventCard.js`, {}, { event, project });
      const { title, children } = shown('Tooltip').find(({ title: words }) => /^Event is in/.test(words));
      assert.equal(title, `Event is in ${halifax}. For participants in that timezone, the project time of ${here} ${toronto} is ${there} ${halifax}`);
      assert.equal([children.props.children].flat().join(''), `(${there} ${halifax})`);
    });
    await t.test('window', async (each) => {
      await drawInApp(each, `${AGENDA}/dialogs/AddEventDialog.js`, {}, { open: true, onClose() {}, selectedTime: '', selectedDate: new Date(start), project });
      const frame = shown('MainCard').find(({ title }) => title === 'Add Event');
      const chips = (part) => (part?.props ? [...(part.type?.displayName === 'Chip' ? [part.props.label] : []), ...[part.props.children].flat(3).flatMap(chips)] : []);
      assert.deepEqual(chips(frame.secondary), [toronto]);
    });
  });
}

test('without a moment the zone keeps its full name: it isn\'t today\'s', async () => {
  const { getTimezoneOffset } = await load('utils/timezone.js');
  assert.equal(getTimezoneOffset('America/Toronto'), 'America/Toronto');
});
