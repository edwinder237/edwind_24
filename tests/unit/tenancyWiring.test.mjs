// Run with: node --test tests/unit/tenancyWiring.test.mjs
//
// Reads the source to check that the tenancy rules are actually used where
// records are looked up, and that project creation takes nothing about
// ownership from the request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TENANCY_FIELDS } from '../../src/lib/prisma/tenancy.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

function sourceFiles(directory) {
  const found = [];
  for (const name of readdirSync(join(ROOT, directory))) {
    const path = `${directory}/${name}`;
    if (statSync(join(ROOT, path)).isDirectory()) {
      found.push(...sourceFiles(path));
    } else if (/\.(js|jsx|mjs|cjs|ts|tsx)$/.test(name)) {
      found.push(path);
    }
  }
  return found.sort();
}

// The code without its comments, so a rule written in a comment does not count as the rule.
function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|[^:'"`\\])\/\/.*$/, '$1'))
    .join('\n');
}

const HELPERS = ['scopedFindMany', 'scopedFindUnique', 'scopedFindFirst', 'scopedCount', 'scopedCreate', 'scopedUpdate', 'scopedUpdateMany', 'scopedDelete', 'scopedDeleteMany', 'scopedAggregate', 'scopedGroupBy'];

// The body of an exported function, from its name to the next export.
function bodyOf(source, name) {
  const start = source.indexOf(`export async function ${name}(`);
  assert.ok(start >= 0, `${name} is exported`);
  const next = source.indexOf('\nexport ', start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

test('every scoped helper checks the model and the caller\'s sub-organizations before it queries', () => {
  const source = withoutComments(read('src/lib/prisma/scopedQueries.js'));

  for (const name of HELPERS) {
    const body = bodyOf(source, name);
    const guard = Math.min(...['addSubOrgFilter(orgContext, model', 'tenancyFieldOf(model)', 'scopedFindUnique(orgContext, model'].map((text) => {
      const at = body.indexOf(text);
      return at === -1 ? Infinity : at;
    }));
    const query = body.search(/prisma\[model\]\./);
    assert.ok(Number.isFinite(guard), `${name}: uses the tenancy rule`);
    assert.ok(query === -1 || guard < query, `${name}: the rule comes before the query`);
  }

  // The filter has no way out: it is built by the rule, for the model, every time.
  assert.match(source, /function addSubOrgFilter\(orgContext, model, where = \{\}\) \{\s*return scopeWhere\(model, accessibleSubOrganizationIds\(orgContext\), where\);\s*\}/);
  assert.doesNotMatch(source, /addSubOrgFilter\(orgContext, where\)/, 'never called without the model');
  assert.doesNotMatch(source, /record\.sub_organizationId\s*&&/, 'a record without the field no longer passes');
  assert.match(source, /if \(!ownsRecord\(owner, ids\)\) \{\s*return null;/, 'a single record is the caller\'s or it is not returned');
  assert.doesNotMatch(source, /sub_organizationId/, 'no field name is written here: it comes from the list');
});

test('req.db scopes the listed models and refuses the others', () => {
  const source = withoutComments(read('src/lib/api/scopedDb.js'));
  assert.match(source, /const SCOPED_MODELS = new Set\(Object\.keys\(TENANCY_FIELDS\)\);/);
  assert.match(source, /if \(typeof prop === 'string' && prisma\[prop\] && typeof prisma\[prop\]\.findMany === 'function'\) \{\s*throw new Error\(/);
  assert.doesNotMatch(source, /return prisma\[prop\];/, 'no unscoped model is handed over');
  assert.match(source, /if \(prop === '\$raw'\) return prisma;/, 'the deliberate way out is still there');
});

test('every use of a scoped helper names a model the helpers can check', () => {
  const pattern = new RegExp(`\\b(${HELPERS.join('|')})\\(\\s*[\\w.]+\\s*,\\s*([^,)]+)`, 'g');
  const used = new Set();
  let calls = 0;

  for (const file of sourceFiles('src')) {
    if (file === 'src/lib/prisma/scopedQueries.js' || file === 'src/lib/api/scopedDb.js') {
      continue;
    }
    for (const match of withoutComments(read(file)).matchAll(pattern)) {
      const model = match[2].trim();
      const literal = /^(['"`])(\w+)\1$/.exec(model);
      assert.ok(literal, `${file}: ${match[1]} is given its model as plain text, not a variable (${model})`);
      assert.ok(Object.prototype.hasOwnProperty.call(TENANCY_FIELDS, literal[2]), `${file}: ${match[1]} on "${literal[2]}", which carries a sub-organization field`);
      used.add(literal[2]);
      calls += 1;
    }
  }

  assert.ok(calls >= 100, `the scan saw the calls (${calls})`);
  assert.ok(used.has('participants') && used.has('projects'));
});

test('project creation takes its owner and its organization from the session', () => {
  const source = withoutComments(read('src/pages/api/projects/db-create-project.js'));

  // The creator: the signed-in user, looked up by the verified id. No stand-in, no new user.
  assert.match(source, /const creator = await prisma\.user\.findUnique\(\{\s*where: \{ workos_user_id: orgContext\.userId \}/);
  assert.match(source, /if \(!creator\) \{\s*return res\.status\(403\)/);
  assert.doesNotMatch(source, /newProject\.createdBy|req\.body\.createdBy/, 'the creator is never read from the request');
  assert.doesNotMatch(source, /prisma\.user\.(create|upsert|findFirst|findMany)\(/, 'no other user is looked for or made');
  assert.match(source, /CreatedBy: creator\.id,/);
  assert.match(source, /updatedby: creator\.id,/);

  // The sub-organization: one of the caller's, or refused.
  assert.match(source, /if \(subOrganizationId === null \|\| !subOrganizationIds\.includes\(subOrganizationId\)\) \{\s*return res\.status\(403\)/);
  assert.match(source, /sub_organizationId: subOrganizationId,/);
  assert.equal((source.match(/newProject\.sub_organizationId/g) || []).length, 3, 'read only where it is checked');

  // Created through the scoped helper, after every linked record was found in the caller's organization.
  const create = source.indexOf("await scopedCreate(orgContext, 'projects', projectData)");
  assert.ok(create > 0, 'the project is created through the scoped helper');
  assert.doesNotMatch(source, /prisma\.(projects|curriculums)\.(create|findUnique|findFirst)\(/, 'no project or curriculum is read or made past the scoped helpers');
  for (const model of ['training_recipients', 'curriculums', 'instructors']) {
    const check = source.indexOf(`scopedFindFirst(orgContext, '${model}'`);
    assert.ok(check > 0 && check < create, `${model}: looked up in the caller's organization before anything is created`);
  }
  assert.doesNotMatch(source, /(trainingRecipientId|curriculumId|instructorId): (parseInt\()?newProject\./, 'no linked id goes from the request into a record');
});
