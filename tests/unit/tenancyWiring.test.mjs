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

test('every use of a scoped helper names a model the helpers can check', () => {
  const pattern = new RegExp(`\\b(${HELPERS.join('|')})\\(\\s*[\\w.]+\\s*,\\s*([^,)]+)`, 'g');
  assert.deepEqual("await scopedFindMany(orgContext, 'projects', {})".match(pattern), ["scopedFindMany(orgContext, 'projects'"], 'the scan sees such a call');

  for (const file of sourceFiles('src')) {
    if (file === 'src/lib/prisma/scopedQueries.js' || file === 'src/lib/api/scopedDb.js') {
      continue;
    }
    for (const match of withoutComments(read(file)).matchAll(pattern)) {
      const model = match[2].trim();
      const literal = /^(['"`])(\w+)\1$/.exec(model);
      assert.ok(literal, `${file}: ${match[1]} is given its model as plain text, not a variable (${model})`);
      assert.ok(Object.prototype.hasOwnProperty.call(TENANCY_FIELDS, literal[2]), `${file}: ${match[1]} on "${literal[2]}", which carries a sub-organization field`);
    }
  }
});

test('project creation takes its owner and its organization from the session', () => {
  const source = withoutComments(read('src/pages/api/projects/db-create-project.js'));

  // The creator: the signed-in user, looked up by the verified id. No stand-in, no new user.
  assert.match(source, /const creator = await signedInPerson\(req\);/);
  assert.match(withoutComments(read('src/lib/api/signedInPerson.js')), /export const signedInPerson = \(req\) => prisma\.user\.findUnique\(\{ where: \{ workos_user_id: req\.orgContext\.userId \}/);
  assert.match(source, /if \(!creator\) \{\s*return res\.status\(403\)/);
  assert.doesNotMatch(source, /newProject\.createdBy|req\.body\.createdBy/, 'the creator is never read from the request');
  assert.doesNotMatch(source, /\.user\.|findColleague/, 'no other user is looked for or made');
  assert.match(source, /CreatedBy: creator\.id,/);
  assert.match(source, /updatedby: creator\.id,/);

  // The sub-organization: one of the caller's, or refused.
  assert.match(source, /if \(!orgContext\.subOrganizationIds\.includes\(subOrganizationId\)\) \{\s*return res\.status\(403\)/);
  assert.match(source, /sub_organizationId: subOrganizationId,/);
  assert.equal((source.match(/newProject\.sub_organizationId/g) || []).length, 1, 'read only where it is checked');

  // Created after every linked record was found in the caller's organization. This is the one question past req.db, which
  // can't check the person who makes it.
  const create = source.indexOf('await req.db.$raw.projects.create({');
  assert.ok(create > 0, 'the project is created in one place');
  assert.equal(source.match(/\$raw/g).length, 1, 'nothing else is read or made past req.db');
  for (const model of ['training_recipients', 'curriculums', 'instructors']) {
    const check = source.indexOf(`req.db.${model}.findUnique(`);
    assert.ok(check > 0 && check < create, `${model}: looked up in the caller's organization before anything is created`);
  }
  assert.doesNotMatch(source, /(trainingRecipientId|curriculumId|instructorId): (parseInt\()?newProject\b|\.\.\.(newProject|req\.body)\b/, 'no linked id goes from the request into a record');
});
