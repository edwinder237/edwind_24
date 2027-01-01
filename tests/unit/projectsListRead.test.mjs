// Run with: node --test tests/unit/projectsListRead.test.mjs
// The projects list reads only what it shows (M7.10, step 1). Every field the screens that use the
// stored list read is in the answer, and nothing else: no curriculum, settings or person rows, no
// email or phone of an instructor. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const { default: route } = await import('../../src/pages/api/projects/fetchProjects.js');
const { PROJECT_LIST_FIELDS } = await import('../../src/lib/projects/projectFields.js');

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

// The screens that read the stored list, and the names they give a project there
const READERS = {
  'src/sections/apps/project-manager/projects-list/ProjectsList.js': ['project', 'a', 'b'],
  'src/sections/apps/project-manager/projects-list/ProjectCard.js': ['Project', 'project'],
  'src/pages/project-manager/training-recipients/index.js': ['project'],
};
// Read on a project but never in the list's answer, before this change or after: they stay undefined
const NEVER_SENT = ['error', 'training_recipient_id', 'status', 'role'];
// What follows a field and is not a field: methods of strings and arrays
const METHODS = new Set(['find', 'filter', 'map', 'some', 'length', 'toLowerCase', 'charAt', 'toString', 'includes', 'split', 'trim']);

/** The answer's fields as paths: id, user.name, sub_organization.organization.title... */
function paths(select, prefix = '') {
  return Object.entries(select).flatMap(([field, value]) => {
    const here = `${prefix}${field}`;
    return value === true ? [here] : [here, ...paths(value.select, `${here}.`)];
  });
}
const SENT = new Set(paths(PROJECT_LIST_FIELDS));

test('every field the screens read of a listed project is in the answer', () => {
  const missing = [];
  for (const [file, names] of Object.entries(READERS)) {
    const source = read(file);
    for (const name of names) {
      const pattern = new RegExp(`(?<![\\w$.])${name}\\??\\.([A-Za-z_$][\\w$]*)((?:\\??\\.[A-Za-z_$][\\w$]*)*)`, 'g');
      for (const [, first, rest] of source.matchAll(pattern)) {
        if (NEVER_SENT.includes(first)) continue;
        let path = first;
        for (const part of rest.split(/\??\./).filter(Boolean)) {
          if (METHODS.has(part) || !SENT.has(`${path}.${part}`)) break;
          path = `${path}.${part}`;
        }
        if (!SENT.has(path)) missing.push(`${file}: ${name}.${first}${rest}`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('the answer holds those fields and no more', async () => {
  store = createSchemaDb(twoOrganizations());
  const res = makeRes();
  await route.GET({ method: 'GET', url: '/api/projects/fetchProjects', query: {}, body: {}, orgContext: structuredClone(OWN_CONTEXT), headers: {}, cookies: {} }, res);
  assert.equal(res.statusCode, 200);
  const { projects } = res.body;
  assert.ok(projects.length > 0);
  const top = Object.keys(PROJECT_LIST_FIELDS);
  for (const project of projects) {
    assert.deepEqual(Object.keys(project).filter((field) => !top.includes(field)), [], 'no field beyond the list');
    for (const instructor of project.project_instructors.map((row) => row.instructor).filter(Boolean)) {
      assert.deepEqual(Object.keys(instructor).sort(), ['firstName', 'lastName'], 'an instructor is a name');
    }
    if (project.training_recipient) assert.deepEqual(Object.keys(project.training_recipient).sort(), ['img', 'name']);
  }
  const text = JSON.stringify(res.body);
  assert.doesNotMatch(text, /"(email|phone|bio|curriculum|project_curriculums|sub_organizationId)"/);
});

test('the list route reads with the named fields, not whole rows', () => {
  const source = read('src/pages/api/projects/fetchProjects.js');
  assert.match(source, /select: PROJECT_LIST_FIELDS/);
  assert.doesNotMatch(source, /\binclude:/);
});
