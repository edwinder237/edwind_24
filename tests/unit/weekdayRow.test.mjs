// Run with: node --test tests/unit/weekdayRow.test.mjs
// The row with the weekdays above the week and the month of the agenda has the colours of the page, also in dark
// colours: the calendar itself makes it white. Both views are the real ones, the calendar in them a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { drawInApp, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

globalThis.fetch = async () => Response.json([]);
const GROUND = '--fc-page-bg-color';
const project = { id: 1, title: 'Made up', participants: [], groups: [] };
const wordsOf = (part) => (part?.props ? [part, ...[part.props.children].flat().flatMap(wordsOf)] : []).filter(({ type }) => type?.displayName === 'Typography');

for (const view of ['FullCalendarWeekViewCQRS', 'FullCalendarMonthViewCQRS']) {
  test(`${view}: the ground and the words of the weekday row`, async (t) => {
    await drawInApp(t, `sections/apps/project-manager/Poject-page/Agenda-tab/views/calendar/${view}.js`, {}, { project, events: [], onEventSelect() {} });
    const own = shown('Box').find(({ sx }) => sx?.['& .fc'])?.sx['& .fc'];
    assert.match(own[GROUND], /^#/, 'the ground is the page\'s');
    const words = wordsOf(shown('FullCalendar')[0].dayHeaderContent({ date: new Date('2027-01-04T17:00:00Z'), text: 'Mon' }));
    assert.ok(words.length > 0);
    for (const { props } of words) assert.equal(props.sx.color, 'text.primary');
  });
}
