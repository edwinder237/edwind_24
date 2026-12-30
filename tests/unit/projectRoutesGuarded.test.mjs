// Run with: node --test tests/unit/projectRoutesGuarded.test.mjs
//
// Reads the project routes that have been moved onto the organization guards and
// checks, method by method, that a guard comes before the first database call.
// The list grows as routes are moved; a route on it cannot quietly lose its guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(`${ROOT}src/pages/api/projects/${path}`, 'utf8');

// Routes under src/pages/api/projects whose every method starts with an organization check.
const GUARDED = [
  'db-create-project.js',
  'instructors.js',
  'parking-lot.js',
  'checklist-participant-progress.js',
  'training-report-data.js',
  'db-delete-many-project_participant.js',
  'move-participant-between-events.js'
];

// What counts as an organization check: a route guard, a scoped helper, or the caller's
// sub-organizations read through the tenancy rule (for a filter the route builds itself).
const GUARD = /\b(requireProject|requireEvent|requireGroup|requireEnrollee|requireEnrolment|requireEnrolments|readSubOrganizationIds|scopedFindFirst|scopedFindUnique|scopedFindMany|scopedCreate|scopedUpdate|scopedDelete)\(/;
// A database call on the shared client or inside a transaction.
const DATABASE_CALL = /\b(prisma|tx)\.[a-z_][A-Za-z_]*\.(findMany|findFirst|findUnique|count|aggregate|groupBy|create|createMany|update|updateMany|upsert|delete|deleteMany)\(/;
// A lookup of the signed-in user's own row by the verified id: allowed before the guard.
const OWN_USER_LOOKUP = /prisma\.user\.findUnique\(\{\s*where: \{ workos_user_id: (orgContext|req\.orgContext)\.userId \}/g;

function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|[^:'"`\\])\/\/.*$/, '$1'))
    .join('\n');
}

// The handler of each HTTP method in a createHandler({...}) call.
function methodSections(source) {
  const marks = [...source.matchAll(/^  (GET|POST|PUT|DELETE|PATCH): /gm)];
  assert.ok(marks.length > 0, 'the route has method handlers');
  return marks.map((mark, index) => ({
    method: mark[1],
    body: source.slice(mark.index, index + 1 < marks.length ? marks[index + 1].index : source.length)
  }));
}

function check(file, source) {
  const problems = [];
  for (const { method, body } of methodSections(source)) {
    const code = body.replace(OWN_USER_LOOKUP, 'OWN_USER_LOOKUP(');
    const firstCall = code.search(DATABASE_CALL);
    if (firstCall === -1) {
      continue; // this method touches no record
    }
    const firstGuard = code.search(GUARD);
    if (firstGuard === -1) {
      problems.push(`${file} ${method}: database call with no organization check`);
    } else if (firstGuard > firstCall) {
      problems.push(`${file} ${method}: database call before the organization check`);
    }
  }
  return problems;
}

test('every method of the moved project routes checks the organization before its first database call', () => {
  const problems = [];
  for (const file of GUARDED) {
    problems.push(...check(file, withoutComments(read(file))));
  }
  assert.deepEqual(problems, []);
});

test('the moved routes no longer turn a request\'s project id into a number by themselves', () => {
  for (const file of GUARDED) {
    assert.doesNotMatch(withoutComments(read(file)), /parseInt\(\s*(req\.(query|body)\.)?projectId\b/, `${file}: the project id comes from the guard`);
  }
});

test('the check itself can tell a guarded method from an unguarded one', () => {
  const guarded = `export default createHandler({
  GET: async (req, res) => {
    const project = await requireProject(req, req.query.projectId);
    return res.json(await prisma.events.findMany({ where: { projectId: project.id } }));
  }
});`;
  assert.deepEqual(check('sample.js', guarded), []);

  const unguarded = guarded.replace('    const project = await requireProject(req, req.query.projectId);\n', '    const project = { id: parseInt(req.query.projectId) };\n');
  assert.deepEqual(check('sample.js', unguarded), ['sample.js GET: database call with no organization check']);

  const tooLate = `export default createHandler({
  DELETE: async (req, res) => {
    await prisma.events.delete({ where: { id: 5 } });
    await requireProject(req, req.query.projectId);
  }
});`;
  assert.deepEqual(check('sample.js', tooLate), ['sample.js DELETE: database call before the organization check']);

  // One method guarded and another not: the unguarded one is still reported.
  const mixed = `export default createHandler({
  GET: async (req, res) => {
    const project = await requireProject(req, req.query.projectId);
    return res.json(await prisma.events.findMany({ where: { projectId: project.id } }));
  },
  PUT: async (req, res) => {
    return res.json(await prisma.events.update({ where: { id: 5 }, data: {} }));
  }
});`;
  assert.deepEqual(check('sample.js', mixed), ['sample.js PUT: database call with no organization check']);

  // A guard written only in a comment does not count.
  const commented = withoutComments(guarded.replace('    const project = await requireProject(req, req.query.projectId);', '    // const project = await requireProject(req, req.query.projectId);\n    const project = { id: 1 };'));
  assert.deepEqual(check('sample.js', commented), ['sample.js GET: database call with no organization check']);
});
