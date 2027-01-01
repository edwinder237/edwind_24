// Run with: node --test tests/unit/comesToRest.test.mjs
// A screen that nobody touches has nothing to do. An effect that sets something, and depends on a list that is made
// anew in every draw, draws the screen again and again and keeps the browser busy without end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { React, act, load, drawScreen, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

test('the field for topics shows what the page holds, and then rests', async (t) => {
  globalThis.fetch = async () => Response.json([{ id: 1, title: 'FIRST' }, { id: 2, title: 'SECOND' }]);
  const { default: TagsPicker } = await load('sections/apps/project-manager/projects-list/tagsPicker.js');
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
      await drawScreen(t, React.createElement(Page));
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
      await drawScreen(t, React.createElement(TagsPicker, { value: saved, handleTagsChange: () => assert.fail('nobody touched it') }));
      assert.deepEqual(chosen(), titles);
    });
  }
});
