// Run with: node --test tests/unit/loadLanguage.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadLanguage } from '../../src/utils/loadLanguage.js';

// A language file that arrives when the test says so
const file = (name) => {
  let arrive;
  const loading = new Promise((resolve) => {
    arrive = () => resolve({ default: name });
  });
  return { load: () => loading, arrive };
};
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('the texts of the wanted language are shown', async () => {
  const shown = [];
  const french = file('fr');
  loadLanguage(french.load, (texts) => shown.push(texts));
  assert.deepEqual(shown, []);
  french.arrive();
  await settled();
  assert.deepEqual(shown, ['fr']);
});

for (const [order, arrivals] of [['after', ['fr', 'en']], ['before', ['en', 'fr']]]) {
  test(`English that arrives ${order} French is ignored once French is wanted`, async () => {
    const shown = [];
    const files = { en: file('en'), fr: file('fr') };
    const stop = loadLanguage(files.en.load, (texts) => shown.push(texts));
    stop();
    loadLanguage(files.fr.load, (texts) => shown.push(texts));
    for (const name of arrivals) {
      files[name].arrive();
      await settled();
    }
    assert.deepEqual(shown, ['fr']);
  });
}
