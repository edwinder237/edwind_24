// Run with: node --test tests/unit/lintRoutes.test.mjs
// The check that runs before code goes in (scripts/lint-api-routes.sh) passes now, and fails on a route without the
// wrapper, past req.db, or without what it accepts. Asked as the check asks it: by its command, in a made-up project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const run = (folder) => {
  const { status, stdout, stderr } = spawnSync('bash', [join(folder, 'scripts/lint-api-routes.sh')], { encoding: 'utf8', cwd: tmpdir() });
  assert.equal(stderr, '');
  return { status, lines: stdout.trim().split('\n') };
};

/** What the check says about these routes */
function lint(t, routes, lists = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'lint-routes-'));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const part of ['scripts', 'tests/helpers']) cpSync(join(ROOT, part), join(folder, part), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(folder, 'node_modules'));
  mkdirSync(join(folder, 'tests/unit'));
  for (const [name, empty] of [['sharedClient.baseline', []], ['sharedClient.stays', {}], ['undeclaredReads.baseline', {}]]) {
    writeFileSync(join(folder, `tests/unit/${name}.json`), JSON.stringify(lists[name] ?? empty));
  }
  mkdirSync(join(folder, 'src/pages/api/rooms'), { recursive: true });
  for (const [name, code] of Object.entries(routes)) writeFileSync(join(folder, `src/pages/api/rooms/${name}.js`), code);
  return run(folder);
}

const file = (name) => `src/pages/api/rooms/${name}.js`;
const WRAPPER = "import { createHandler } from '../../../lib/api/createHandler';\n";
const SHARED = "import prisma from '../../../lib/prisma';\n";
const ROUTES = {
  good: `${WRAPPER}export default createHandler({ accepts: { GET: { query: { id: id('x') } } }, GET: (req) => req.db.rooms.findFirst({ where: { id: req.query.id } }) });`,
  bare: `${WRAPPER}// createHandler({})\nexport default function handler(req, res) { res.end(); }`,
  shared: `${SHARED}${WRAPPER}export default createHandler({ GET: () => prisma.rooms.findMany() });`,
  raw: `${WRAPPER}export default createHandler({ GET: (req) => req.db.$raw.rooms.findMany() });`,
  reads: `${WRAPPER}export default createHandler({ PUT: (req) => req.body.title, DELETE: (req) => req.query.id });`
};

test('the routes of this project pass', () => {
  assert.deepEqual([run(ROOT).status, run(ROOT).lines.length], [0, 1]);
});

test('each kind of route that the check is for fails, and says why', (t) => {
  const { status, lines } = lint(t, ROUTES);
  assert.equal(status, 1);
  assert.deepEqual(lines, [
    `ERROR: ${file('bare')} isn't made with createHandler()`,
    `ERROR: ${file('raw')} asks the shared client or req.db.$raw: use req.db`,
    `ERROR: ${file('shared')} asks the shared client or req.db.$raw: use req.db`,
    `ERROR: ${file('reads')} doesn't say in \`accepts\` what PUT and DELETE reads`,
    'FAILED: 4 to repair.'
  ]);
});

test('one that is on its list passes, and only for what is listed', (t) => {
  const { bare, ...others } = ROUTES;
  const listed = { 'sharedClient.baseline': [file('shared')], 'sharedClient.stays': { 'a reason': [file('raw')] }, 'undeclaredReads.baseline': { [file('reads')]: 'PUT' } };
  assert.deepEqual(lint(t, others, listed), { status: 1, lines: [`ERROR: ${file('reads')} doesn't say in \`accepts\` what DELETE reads`, 'FAILED: 1 to repair.'] });
  listed['undeclaredReads.baseline'][file('reads')] = 'PUT DELETE';
  assert.equal(lint(t, others, listed).status, 0);
});
