// Run with: node --test tests/unit/comesToRest.test.mjs
// A screen that nobody touches has nothing to do. An effect that sets something, and depends on a list that is made
// anew in every draw, draws the screen again and again and keeps the browser busy without end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { React, act, load, drawScreen, drawInApp, shown, press } = require('../helpers/drawnScreen.cjs');

test('the field for topics shows what the page holds, and then rests', async (t) => {
  globalThis.fetch = async () => Response.json([{ id: 1, title: 'FIRST' }, { id: 2, title: 'SECOND' }]);
  const { default: TagsPicker } = await load('sections/apps/project-manager/projects-list/tagsPicker.js');
  const { store } = await load('store/index.js');
  const inApp = (part) => React.createElement(require('react-redux').Provider, { store }, part); // it says there what went wrong
  const chosen = () => shown('Autocomplete')[0].value;
  const choose = (titles) => act(async () => { await shown('Autocomplete')[0].onChange({}, titles); });

  // The page of a curriculum holds a list, the form of a project a text
  for (const [kind, write] of [['a list', (titles) => titles], ['a text', JSON.stringify]]) {
    await t.test(kind, async (t) => {
      let changes = 0;
      let held;
      let hold;
      const Page = () => {
        [held, hold] = React.useState(write(['FIRST']));
        return React.createElement(TagsPicker, { value: held, handleTagsChange: (titles) => { changes += 1; hold(write(titles)); } });
      };
      await drawScreen(t, inApp(React.createElement(Page)));
      assert.deepEqual([chosen(), changes], [['FIRST'], 0], 'nobody chose anything yet');

      await choose(['FIRST', 'SECOND']);
      assert.deepEqual([chosen(), held, changes], [['FIRST', 'SECOND'], write(['FIRST', 'SECOND']), 1]);
      await choose([]);
      assert.deepEqual([chosen(), held], [[], write([])]);

      // What the page reads later, after a save for example
      await act(async () => hold(write(['SECOND'])));
      assert.deepEqual([chosen(), changes], [['SECOND'], 2]);
    });
  }

  const OLDER = [[[{ title: 'FIRST' }, { label: 'SECOND' }, null], ['FIRST', 'SECOND']], ['not a list', []], [null, []], [undefined, []]];
  for (const [saved, titles] of OLDER) {
    await t.test(`an older project holds ${JSON.stringify(saved)}`, async (t) => {
      await drawScreen(t, inApp(React.createElement(TagsPicker, { value: saved, handleTagsChange: () => assert.fail('nobody touched it') })));
      assert.deepEqual(chosen(), titles);
    });
  }
});

test('the shared table hides the columns it is told to, and then rests', async (t) => {
  const { default: AppTable } = await load('components/AppTable.js');
  const COLUMNS = ['name', 'city', 'phone'].map((accessor) => ({ Header: accessor, accessor }));
  const DATA = [{ name: 'A', city: 'B', phone: 'C' }];
  const columnsShown = () => shown('HidingSelect')[0].allColumns.filter(({ isVisible }) => isVisible).map(({ id }) => id);

  // A page writes its lists in place, so each of its draws brings new ones. Or it has none
  for (const [kind, lists, visible] of [
    ['no lists', () => ({}), ['name', 'city', 'phone']],
    ['lists written in place', () => ({ initialHiddenColumns: ['phone'], responsiveHiddenColumns: ['city'] }), ['name', 'city']]
  ]) {
    await t.test(kind, async (t) => {
      let drawPage;
      const Page = () => {
        drawPage = React.useReducer((count) => count + 1, 0)[1];
        return React.createElement(AppTable, { columns: COLUMNS, data: DATA, showColumnToggle: true, ...lists() });
      };
      await drawScreen(t, React.createElement(Page));
      assert.deepEqual(columnsShown(), visible);

      // What a person hides stays hidden when the page is drawn again
      await act(async () => shown('HidingSelect')[0].setHiddenColumns(['name']));
      await act(async () => drawPage());
      assert.deepEqual(columnsShown(), ['city', 'phone']);
    });
  }
});

test('the list of projects rests behind the window for a new one', async (t) => {
  const { default: axios } = await load('utils/axios.js');
  axios.defaults.adapter = async (config) => ({ data: config.url.endsWith('/fetchProjects') ? { projects: [] } : [], status: 200, headers: {}, config });
  const store = await drawInApp(t, 'sections/apps/project-manager/projects-list/ProjectsList.js');
  await act(async () => { store.dispatch({ type: 'user/fetchUser/fulfilled', payload: { id: 'made-up', role: 'admin' } }); });

  // From its second step on, the window tells the list after each draw that something would be lost
  await press('Add Project');
  await act(async () => shown('StepLabel')[1].onClick());
  assert.equal(shown('Stepper')[0].activeStep, 1);
});
