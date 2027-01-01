// Run with: node --test tests/unit/detailedDayView.test.mjs
// The "Detailed Timeline View" of the agenda draws every session of the day, as the other view does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { React, act, drawInApp, load, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');
globalThis.fetch = async () => Response.json([]);

test('one after the other, two in an hour, one during another, and outside the hours of the project', async (t) => {
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  await store.dispatch(projectApi.util.upsertQueryData('getProjectSettings', 7, { settings: { timezone: 'UTC' } }));
  const project = { id: 7, title: 'Made up', project_settings: { startOfDayTime: '09:00', endOfDayTime: '17:00' } };
  const session = (title, from, to) => ({ id: title, title, start: `2027-01-05T${from}:00.000Z`, end: `2027-01-05T${to}:00.000Z`, event_groups: [], event_attendees: [] });
  const events = [session('early', '07:00', '08:00'), session('long', '09:00', '12:00'), session('during', '10:30', '11:00'), session('same hour', '10:45', '11:15'), session('late', '19:00', '20:00')];
  await drawInApp(t, 'sections/apps/project-manager/Poject-page/Agenda-tab/views/timeline/AgendaTimeline.js', { id: '7' }, { project, events, onEventSelect() {} });
  const titles = () => shown('Typography').flatMap(({ children }) => React.Children.toArray(children)).filter((text) => events.some(({ title }) => title === text));
  const inTheList = titles();
  await act(async () => shown('Tooltip').find(({ title }) => title === 'Detailed Timeline View').children.props.onClick());
  assert.equal(inTheList.length, 5);
  assert.deepEqual(titles(), ['early', 'long', 'during', 'same hour', 'late']);
});
