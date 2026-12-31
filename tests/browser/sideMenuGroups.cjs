// Browser check, run by hand (not in the test step): the side menu while the Admin group appears
// and disappears, with the menu mounted the whole time.
//   npx next dev -p 3997   then   node tests/browser/sideMenuGroups.cjs 3997
// Made-up user; every API call is answered here, nothing reaches a server; the user is changed
// through the app's own store, as the browser's Redux tools would. It fails (exit 1) on an error
// or when the menu is gone.
const { chromium } = require('playwright');
const port = process.argv[2] || '3997';
const user = { id: 'user_test', email: 'person@example.test', firstName: 'Test', lastName: 'Person', name: 'Test Person',
  role: 'member', appRole: 'member', organizationId: 'org_test', organizationName: 'Example Org', sub_organizationId: 1,
  subOrganizationName: 'Example Org', memberships: [], permissions: [], info: { onboardingComplete: true },
  subscription: { status: 'active', planId: 'professional' } };
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && !/MISSING_TRANSLATION|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  // Keep the store, as the browser's Redux tools would
  await page.addInitScript(() => {
    window.__REDUX_DEVTOOLS_EXTENSION_COMPOSE__ = () => (...enhancers) => (createStore) => (...args) => {
      const store = enhancers.reduceRight((made, enhancer) => enhancer(made), createStore)(...args);
      window.__appStore = store;
      return store;
    };
  });
  await page.route('**/api/**', (route) => new URL(route.request().url()).pathname === '/api/user' ? route.fulfill({ json: user }) : route.fulfill({ json: {} }));
  await page.goto(`http://127.0.0.1:${port}/projects`, { waitUntil: 'networkidle', timeout: 180000 });
  const adminShown = () => page.evaluate(() => document.querySelectorAll('.MuiDrawer-root .MuiListItemButton-root').length);
  const steps = [];
  steps.push(['member', await adminShown()]);
  for (const role of ['admin', 'member', 'admin']) {
    await page.evaluate((next) => window.__appStore.dispatch({ type: 'user/setUser', payload: next }), { ...user, role, appRole: role });
    await page.waitForTimeout(1200);
    steps.push([role, await adminShown()]);
  }
  const menuStillThere = await page.evaluate(() => document.querySelectorAll('.MuiDrawer-root .MuiListItemButton-root').length > 0);
  const result = { storeFound: await page.evaluate(() => Boolean(window.__appStore)), steps, menuStillThere, errors: [...new Set(errors)].slice(0, 4) };
  console.log(JSON.stringify(result));
  await browser.close();
  const shown = steps.map(([, entries]) => entries);
  const ok = result.storeFound && menuStillThere && errors.length === 0 && shown[1] > shown[2] && shown[3] === shown[1];
  process.exit(ok ? 0 : 1);
})();
