// Run with: node --test tests/unit/publicPagePart.test.mjs
// The menu of the public page is on other pages too, such as the sign-up page. There it opens the public page at the
// part that was asked for, and that page goes to it while its parts come.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { React, act, load, drawScreen } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');
const { default: publicPagePart } = await load('utils/publicPagePart.js');
const { default: useOpenAtPart } = await load('hooks/useOpenAtPart.js');

const source = (file) => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');
/** What is on the page, and how often it was gone to */
const onPage = (parts) => { document.getElementById = (id) => parts[id] ?? null; };
const part = () => { const gone = []; return { gone, scrollIntoView: (how) => gone.push(how) }; };

test('every link of the menu and of the foot names a part that the public page has', () => {
  const named = ['layout/Header.js', 'layout/FooterBlock.js'].flatMap((file) => [...source(file).matchAll(/publicPagePart\('([\w-]+)'\)/g)].map(([, name]) => name));
  assert.equal(named.length, 10, 'four in the menu, four in the one of a phone, two at the foot');
  const there = ['PainPointBlock', 'FeatureBlock', 'PricingBlock', 'ContactBlock'].flatMap((file) => [...source(`sections/landing/${file}.js`).matchAll(/\bid="([\w-]+)"/g)].map(([, name]) => name));
  assert.deepEqual(named.filter((name) => !there.includes(name)), []);
});

test('the link moves to the part on the public page, and opens that page from any other', () => {
  const { href, onClick } = publicPagePart('pricing');
  assert.equal(href, '/#pricing');
  let kept = 0;
  const click = () => onClick({ preventDefault: () => { kept += 1; } });
  onPage({});
  click();
  assert.equal(kept, 0, 'the browser follows the link');
  const pricing = part();
  onPage({ pricing });
  click();
  assert.deepEqual([kept, pricing.gone], [1, [{ behavior: 'smooth' }]]);
});

test('opened at a part: there each time the page grows, until somebody moves it', async (t) => {
  let grows;
  let isWatching = false;
  globalThis.ResizeObserver = class { constructor(then) { grows = () => isWatching && then(); } observe() { isWatching = true; } disconnect() { isWatching = false; } };
  const heard = {};
  t.mock.method(globalThis, 'addEventListener', (name, then) => { heard[name] = then; });
  t.after(() => { delete globalThis.ResizeObserver; window.location.hash = ''; });
  const Page = () => { useOpenAtPart(); return null; };

  window.location.hash = '';
  await drawScreen(t, React.createElement(Page));
  assert.equal(isWatching, false, 'opened as always');

  window.location.hash = '#pricing';
  const parts = {};
  onPage(parts);
  await drawScreen(t, React.createElement(Page));
  grows();
  parts.pricing = part();
  grows();
  grows();
  assert.equal(parts.pricing.gone.length, 2);
  await act(async () => heard.wheel());
  grows();
  assert.equal(parts.pricing.gone.length, 2, 'left alone');
});
