// Run with: node --test tests/unit/apiCallsMatchRoutes.test.mjs
// Every call in the app's data layer (the files in store/api) goes to a route that exists
// and accepts its method. A call that does not is refused before the route runs. The same for the calls the screens
// and the older stores make themselves, with axios or fetch.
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

const methodsOf = (file) => [...readFileSync(file, 'utf8').matchAll(/(?:^  |createHandler\(\{[^\n]*?)(GET|POST|PUT|DELETE|PATCH):/gm)].map((match) => match[1]);

const source = readdirSync(`${SRC}store/api`).sort().map((file) => readFileSync(`${SRC}store/api/${file}`, 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
// The owner console asks each provider's usage at its own address, one per provider it names
const usageServices = JSON.parse((/USAGE_SERVICES = (\[[^\]]*\])/.exec(source)?.[1] ?? '[]').replaceAll("'", '"'));
const calls = [...source.matchAll(/(\w+): builder\.(?:query|mutation)\(\{([\s\S]*?)(?=\n    \w+: builder\.|\n  \}\),?\n)/g)].map(([, name, body]) => ({
  name,
  custom: /queryFn/.test(body),
  // An address with its question: asked(the address, the question), in the owner console
  url: (/url: (?:asked\()?[`'"]([^`'"]+)[`'"]/.exec(body) || /=>\s+(?:asked\()?[`'"]([^`'"]+)[`'"]/.exec(body) || [])[1],
  method: (/method: '(\w+)'/.exec(body) || [, 'GET'])[1]
})).concat(
  // The course content's and objectives' changes, each written as change(builder, its address under courses/, its method)
  [...source.matchAll(/(\w+): change\(builder, '([^']+)'(?:, '(\w+)')?(?:, \w+)?\)/g)].map(([, name, url, method = 'POST']) => ({ name, url: `courses/${url}`, method })),
  // The organisation's changes: change(builder, their address, what they name, …), all sent as a POST
  [...readFileSync(`${SRC}store/api/organizationApi.js`, 'utf8').matchAll(/(\w+): change\(builder, '([^']+)', \[/g)].map(([, name, url]) => ({ name, url, method: 'POST' }))
).flatMap((call) => (call.url?.includes('${service}') ? usageServices.map((service) => ({ ...call, name: `${call.name} ${service}`, url: call.url.replace('${service}', service) })) : [call]));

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
    const methods = methodsOf(file);
    if (!methods.includes(method)) refused.push(`${name}: ${method} ${url}, the route accepts ${methods.join(', ')}`);
  }
  assert.deepEqual(refused, []);
  assert.deepEqual(missing.sort(), [...WITHOUT_A_ROUTE].sort());
});

// Calls in old code that no screen runs (issue #252). This list may only get shorter: take a call out when its code is
// deleted, and send a new one to a route that exists.
const OLD_CALLS = {
  'lib/features/useFeatureAccess.js': ['POST /api/features/check-access', 'GET /api/features/resource-usage', 'GET /api/features/available'],
  'sections/apps/project-manager/Poject-page/Agenda-tab/services/eventAPI.js': ['PUT /api/calendar/db-update-event', 'DELETE /api/calendar/db-delete-event'],
  'store/entities/eventsSlice.js': ['GET /api/projects/fetchEvents', 'PUT /api/calendar/db-update-event', 'DELETE /api/calendar/db-delete-event'],
  'store/entities/groupsSlice.js': ['GET /api/projects/fetchGroupsDetails', 'PUT /api/projects/update-group', 'DELETE /api/projects/remove-group'],
  'store/entities/participantsSlice.js': ['GET /api/projects/fetchParticipants', 'PUT /api/projects/updateParticipant', 'DELETE /api/projects/removeParticipant', 'POST /api/projects/batchUpdateParticipants'],
  'store/reducers/menu.js': ['GET /api/dashboard'],
  'store/reducers/project/projects.js': ['GET /api/projects/fetchEvents'],
  'store/reducers/project/settings.js': ['POST /api/projects/topics', 'DELETE /api/projects/topics'],
  'store/reducers/projects.js': ['POST /api/projects/groups', 'GET /api/projects/fetchEvents'],
  'store/reducers/user.js': ['POST /api/logout']
};

const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// What stands between the bracket at `open` and the one that closes it
function inBrackets(text, open) {
  let depth = 0;
  let quote = null;
  for (let i = open; i < text.length; i++) {
    if (quote) {
      if (text[i] === '\\') i++;
      else if (text[i] === quote) quote = null;
    } else if (`'"\``.includes(text[i])) quote = text[i];
    else if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i]) && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** The calls in a file, each as 'METHOD address'. An address that is only known while the page runs isn't read. */
function callsIn(text) {
  const addresses = Object.fromEntries([...text.matchAll(/\b(\w+): ?(['"`])(\/api\/[^'"`]+)\2/g)].map(([, name, , url]) => [name, url]));
  const found = [];
  for (const { 1: name, 2: verb, 0: start, index } of text.matchAll(/(?<![\w.])(axios|apiCache|fetch)(?:\.(get|post|put|patch|delete))?\(/g)) {
    const asked = inBrackets(text, index + start.length - 1).trim();
    const url = /^(['"`])(\/?api\/[\s\S]*?)\1/.exec(asked)?.[2] ?? addresses[/^\w+\.(\w+)\b/.exec(asked)?.[1]];
    if (!url) continue;
    const verbs = verb ? [verb.toUpperCase()] : [.../\bmethod: ?([^,}\n]+)/.exec(asked)?.[1].matchAll(/['"](\w+)['"]/g) ?? []].map((match) => match[1]);
    for (const method of verbs.length ? verbs : ['GET']) found.push(`${method} ${url.split('?')[0]}`);
  }
  return found;
}

test('reading a file: how it asks, and where', () => {
  assert.deepEqual(callsIn(`
    const routes = { one: '/api/a/one' };
    axios.get('/api/a?x=1'); axios.post(routes.one, { b: ')' }); axios.delete(\`/api/a/\${id}?y=\${y}\`);
    fetch('/api/b'); fetch(\`/api/b/\${id}\`, { headers: { 'Content-Type': 'x' }, method: 'POST' });
    fetch('/api/c', { method: edited ? 'PUT' : 'POST' }); fetch(address); other.fetch('/api/d'); fetch('https://elsewhere.test/api/x');
  `), ['GET /api/a', 'POST /api/a/one', 'DELETE /api/a/${id}', 'GET /api/b', 'POST /api/b/${id}', 'PUT /api/c', 'POST /api/c']);
});

test('every call that a screen or an older store makes itself has a route that accepts its method', () => {
  const refused = [];
  let read = 0;
  for (const file of readdirSync(SRC, { recursive: true }).filter((name) => /\.jsx?$/.test(name) && !name.startsWith('pages/api/')).sort()) {
    for (const call of callsIn(code(readFileSync(SRC + file, 'utf8')))) {
      read++;
      const [method, url] = call.split(' ');
      const route = routeFile(url);
      if ((route && methodsOf(route).includes(method)) || OLD_CALLS[file]?.includes(call)) continue;
      refused.push(`${file}: ${call}, ${route ? `the route accepts ${methodsOf(route).join(', ')}` : 'there is no such route'}`);
    }
  }
  assert.ok(read >= 250, `calls read (${read})`);
  assert.deepEqual(refused, []);
});
