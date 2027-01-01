// Run with: node --test tests/unit/fitsAPhone.test.mjs
// What doesn't fit a narrow screen can be slid to: a finger reaches every tab and every button of a table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { React, load, drawInApp, shown } = require('../helpers/drawnScreen.cjs');

const CARD = 'sections/apps/project-manager/Poject-page/Agenda-tab/features/events/components/DraggableEventCard.js';
const sources = globSync('src/**/*.js').map((file) => [file, readFileSync(file, 'utf8')]);

test('a row of more than three tabs slides, for MUI cuts off what doesn\'t fit', () => {
  const rows = sources.flatMap(([file, source]) => [...source.matchAll(/<Tabs\b([\s\S]*?)<\/Tabs>/g)].map(([, row]) => ({ file, row })));
  assert.ok(rows.length > 10, 'the rows are found');
  const many = ({ row }) => row.match(/<Tab\b/g)?.length > 3;
  const slides = ({ row }) => /variant="scrollable"/.test(row.split(/<Tab\b/)[0]);
  assert.deepEqual(rows.filter((row) => many(row) && !slides(row)).map(({ file }) => file), []);
});

test('the app\'s table stands in a part that slides', () => {
  const tables = sources.flatMap(([file, source]) => [...source.matchAll(/<AppTable\b/g)].map(({ index }) => ({ file, above: source.slice(0, index) })));
  assert.ok(tables.length > 5, 'the tables are found');
  assert.deepEqual(tables.filter(({ above }) => above.lastIndexOf('<ScrollX>') <= above.lastIndexOf('</ScrollX>')).map(({ file }) => file), []);
});

test('the chooser of an event\'s group starts on the group it has, and never on "Remove Group"', async (t) => {
  const [{ store }, { setAgendaData }] = [await load('store/index.js'), await load('store/reducers/project/agenda.js')];
  const groups = [{ id: 1, groupName: 'First' }, { id: 2, groupName: 'Second' }];
  store.dispatch(setAgendaData({ groups }));
  const inside = (node, name) => React.Children.toArray(node).flatMap((child) => (typeof child !== 'object' ? [] : [...(child.type?.displayName === name ? [child.props] : []), ...inside(child.props.children, name)]));
  const startsAt = async (own) => {
    const event = { id: 5, title: 'Made up', eventType: 'course', start: '2027-01-05T14:00:00.000Z', end: '2027-01-05T15:00:00.000Z', event_groups: own.map((group) => ({ groups: group })), event_participants: [] };
    await drawInApp(t, CARD, {}, { event });
    const chooser = shown('Popover').findLast(({ children }) => inside(children, 'MenuList').length);
    return inside(chooser.children, 'MenuItem').filter(({ autoFocus }) => autoFocus).map(({ children }) => inside(children, 'Typography').map(({ children: text }) => text)[0]);
  };
  assert.deepEqual(await startsAt([groups[1]]), ['Second']);
  assert.deepEqual(await startsAt([]), ['First']);
});
