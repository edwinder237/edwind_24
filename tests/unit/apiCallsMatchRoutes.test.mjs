// Run with: node --test tests/unit/apiCallsMatchRoutes.test.mjs
// Every call in the app's data layer (store/api/projectApi.js and the parts added to it) goes to a route that exists
// and accepts its method. A call that does not is refused before the route runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const ROUTES = `${SRC}pages/api/`;

// Calls no screen uses, to routes that were removed. Take one out of here when it is deleted.
const WITHOUT_A_ROUTE = ['assignCurriculumToGroup', 'removeCurriculumFromGroup'];

// The file that answers an address, following [name] folders and files for its variable parts
function routeFile(url) {
  const parts = url.replace(/^\/?(api\/)?/, '').split('?')[0].split('/').filter(Boolean);
  let folder = ROUTES;
  for (const [index, part] of parts.entries()) {
    const names = existsSync(folder) ? readdirSync(folder) : [];
    const variable = (file) => names.find((name) => name.startsWith('[') && name.endsWith('.js') === file);
    const isVariable = part.includes('$');
    if (index < parts.length - 1) {
      const next = isVariable || !names.includes(part) ? variable(false) : part;
      if (!next) return null;
      folder += `${next}/`;
      continue;
    }
    const file = (!isVariable && [`${part}.js`, `${part}/index.js`].find((name) => existsSync(folder + name))) || variable(true);
    if (file) return folder + file;
    const inFolder = variable(false);
    return inFolder && existsSync(`${folder}${inFolder}/index.js`) ? `${folder}${inFolder}/index.js` : null;
  }
  return null;
}

const source = ['projectApi.js', 'courseApi.js', 'courseContentApi.js', 'courseObjectivesApi.js', 'trainingPlansApi.js', 'organizationApi.js'].map((file) => readFileSync(`${SRC}store/api/${file}`, 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
const calls = [...source.matchAll(/(\w+): builder\.(?:query|mutation)\(\{([\s\S]*?)(?=\n    \w+: builder\.|\n  \}\),?\n)/g)].map(([, name, body]) => ({
  name,
  custom: /queryFn/.test(body),
  url: (/url: [`'"]([^`'"]+)[`'"]/.exec(body) || /=> [`'"]([^`'"]+)[`'"]/.exec(body) || [])[1],
  method: (/method: '(\w+)'/.exec(body) || [, 'GET'])[1]
})).concat(
  // The course content's and objectives' changes, each written as change(builder, its address under courses/, its method)
  [...source.matchAll(/(\w+): change\(builder, '([^']+)'(?:, '(\w+)')?(?:, \w+)?\)/g)].map(([, name, url, method = 'POST']) => ({ name, url: `courses/${url}`, method })),
  // The organisation's changes: change(builder, their address, what they name, …), all sent as a POST
  [...readFileSync(`${SRC}store/api/organizationApi.js`, 'utf8').matchAll(/(\w+): change\(builder, '([^']+)', \[/g)].map(([, name, url]) => ({ name, url, method: 'POST' }))
);

test('every call has a route that accepts its method', () => {
  const checked = calls.filter((call) => call.url);
  assert.ok(checked.length >= 60, `calls read (${checked.length})`);
  assert.deepEqual(calls.filter((call) => !call.url && !call.custom).map((call) => call.name), []);
  const refused = [];
  const missing = [];
  for (const { name, url, method } of checked) {
    const file = routeFile(url);
    if (!file) {
      missing.push(name);
      continue;
    }
    const methods = [...readFileSync(file, 'utf8').matchAll(/(?:^  |createHandler\(\{[^\n]*?)(GET|POST|PUT|DELETE|PATCH):/gm)].map((match) => match[1]);
    if (!methods.includes(method)) refused.push(`${name}: ${method} ${url}, the route accepts ${methods.join(', ')}`);
  }
  assert.deepEqual(refused, []);
  assert.deepEqual(missing.sort(), [...WITHOUT_A_ROUTE].sort());
});
