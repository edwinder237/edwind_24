// Run with: node --test tests/unit/pressedAndNothing.test.mjs
// Every button and link does what it says, or is off and says that it isn't available yet. No page shows a state that
// nobody has read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { React, act, load, drawInApp, drawScreen, shown, press } = require('../helpers/drawnScreen.cjs');

const wordsIn = (node) => React.Children.toArray(node).map((child) => (typeof child === 'object' ? wordsIn(child.props.children) : child)).join('');
const inside = (node, name) => React.Children.toArray(node).flatMap((child) => (typeof child !== 'object' ? [] : [...(child.type?.displayName === name ? [child.props] : []), ...inside(child.props.children, name)]));
const buttons = () => [...shown('Button'), ...shown('IconButton'), ...shown('Tooltip').flatMap(({ children }) => inside(children, 'IconButton'))];

const signIn = async () => (await load('store/index.js')).store.dispatch({ type: 'user/fetchUser/fulfilled', payload: { id: 1, email: 'somebody@made-up.test', role: 'owner', isPlatformAdmin: true } });

test('the prices on the public page: to the sign-up, and to the page for larger organizations', async (t) => {
  const { default: PricingBlock } = await load('sections/landing/PricingBlock.js');
  const { IntlProvider } = require('react-intl');
  // Its parts move in when they are seen: here they are only asked for, not drawn
  let page;
  const Asked = () => { page = PricingBlock(); return null; };
  await drawScreen(t, React.createElement(IntlProvider, { locale: 'en', onError() {} }, React.createElement(Asked)));
  assert.deepEqual(inside(page, 'Button').map(({ href }) => href), ['/signup', '/signup', '/enterprise']);
});

test('the system page shows no state that nobody has read, and nothing to press that does nothing', async (t) => {
  await signIn();
  await drawInApp(t, 'pages/internal/system.js');
  const everything = shown('ListItem').map(({ children }) => children);
  assert.ok(everything.length > 8, 'the page is there');
  assert.deepEqual(everything.flatMap((children) => [...inside(children, 'Switch'), ...inside(children, 'Chip')]), []);
  const off = everything.flatMap((children) => inside(children, 'Button'));
  assert.deepEqual(off.map(({ disabled, children }) => [disabled, children]), [[true, 'Clear (Not available yet)'], [true, 'Send (Not available yet)']]);
  assert.ok(buttons().every(({ onClick, disabled }) => onClick || disabled));
});

test('"Reset" gives back what is saved', async (t) => {
  const organization = { id: 1, title: 'Made up', description: 'Saved', logo_url: 'https://made-up.test/logo.png', info: { website: 'https://saved.test' }, sub_organizations: [{ id: 2, title: 'Training' }] };
  globalThis.fetch = async () => Response.json({ organization });
  await drawInApp(t, 'sections/apps/organization/OrganizationFormTab.js');
  await act(() => new Promise((done) => { setTimeout(done, 30); }));
  const website = () => shown('TextField').find(({ name }) => name === 'website');
  await act(async () => website().onChange({ target: { name: 'website', value: 'https://typed.test' }, persist() {} }));
  await press('Remove Logo');
  assert.deepEqual([website().value, shown('Button').some(({ children }) => children === 'Remove Logo')], ['https://typed.test', false]);
  await press('Reset');
  assert.deepEqual([website().value, shown('Button').some(({ children }) => children === 'Remove Logo')], ['https://saved.test', true]);
});
