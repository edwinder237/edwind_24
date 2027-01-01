// Run with: node --test tests/unit/courseVersionLock.test.mjs
// Once somebody has started a course's version, its modules and activities stay as they are. And what is made or taken out
// otherwise is a line in the course's history, with the version that the course has from then on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', permissions: [] };
let store;
useAsSharedClient(() => store);

// Organization B (sub-organization 3) trains people too: by an older link one of them is in the course of organization A
const made = () => ({
  user: [{ id: 'u-a', workos_user_id: 'user_a', name: 'Signed In', email: 'a@example.test' }],
  courses: [{ id: 5, title: 'Course', version: '1.4.2', currentVersionId: 50, sub_organizationId: 1 }],
  course_versions: [{ id: 50, courseId: 5, version: '1.4.2' }],
  modules: [{ id: 51, title: 'Module', courseId: 5, moduleOrder: 1 }],
  activities: [{ id: 511, title: 'Activity', moduleId: 51, ActivityOrder: 1 }],
  projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }, { id: 30, title: 'Other', sub_organizationId: 3 }],
  events: [{ id: 101, title: 'Session', projectId: 10, courseId: 5, courseVersionId: 50 }, { id: 301, title: 'Other', projectId: 30, courseId: 5, courseVersionId: null }],
  project_participants: [{ id: 11, projectId: 10 }, { id: 31, projectId: 30 }],
  courses_enrollee_progress: [],
  event_module_progress: [],
});

const CHANGES = [
  ['courses/createActivity', 'POST', { moduleId: 51, title: 'New' }],
  ['courses/updateActivity', 'PUT', { id: 511, title: 'Renamed' }],
  ['courses/deleteActivity', 'DELETE', { id: '511' }],
  ['courses/db-create-module', 'POST', { module: { title: 'New', courseId: 5 } }],
  ['courses/db-update-module', 'POST', { moduleId: 51, editedModule: { title: 'Renamed' } }],
  ['courses/db-delete-module', 'POST', { moduleId: 51 }],
];
const change = async ([path, method, values]) => {
  const route = (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;
  return callRoute(route, method, { orgContext: A, [method === 'DELETE' ? 'query' : 'body']: values });
};

const STARTED = {
  'somebody of an own project': { courses_enrollee_progress: [{ id: 1, courseId: 5, courseVersionId: 50, enrolleeId: 11 }] },
  'somebody of another organization\'s project': { courses_enrollee_progress: [{ id: 1, courseId: 5, courseVersionId: 50, enrolleeId: 31 }] },
  'somebody before courses had versions': { courses_enrollee_progress: [{ id: 1, courseId: 5, courseVersionId: null, enrolleeId: 31 }] },
  'an own session': { event_module_progress: [{ id: 1, eventId: 101, moduleId: 51 }] },
  'another organization\'s session': { event_module_progress: [{ id: 1, eventId: 301, moduleId: 51 }] },
};
for (const [who, progress] of Object.entries(STARTED)) {
  test(`started by ${who}: no module or activity changes`, async () => {
    for (const one of CHANGES) {
      store = createSchemaDb({ ...made(), ...progress });
      const { statusCode, body } = await change(one);
      assert.equal(statusCode, 403, one[0]);
      const { message, ...rest } = body;
      assert.deepEqual(rest, { success: false, error: 'Version locked', requiresNewVersion: true, courseId: 5 }, one[0]);
      assert.match(message, /^This course version \(1\.4\.2\) has participants who have started\./);
      assert.deepEqual(store.writes, [], one[0]);
    }
  });
}

test('not started, or without a version: each change goes through', async () => {
  for (const currentVersionId of [50, null]) {
    for (const one of CHANGES) {
      store = createSchemaDb({ ...made(), courses: [{ ...made().courses[0], currentVersionId }] });
      assert.ok((await change(one)).statusCode < 300, one[0]);
    }
  }
});

test('the history: what was made keeps the version, what was taken out raises it', async () => {
  const LINES = {
    'courses/createActivity': ['activity', 'create', { title: 'New' }, '1.4.2'],
    'courses/deleteActivity': ['activity', 'delete', { deletedTitle: 'Activity' }, '1.4.3'],
    'courses/db-create-module': ['module', 'create', { title: 'New' }, '1.4.2'],
    'courses/db-delete-module': ['module', 'delete', { deletedTitle: 'Module' }, '1.5.0'],
  };
  for (const one of CHANGES.filter(([path]) => LINES[path])) {
    store = createSchemaDb(made());
    const { body } = await change(one);
    const [entityType, actionType, metadata, version] = LINES[one[0]];
    const [line, ...more] = store.tables.course_audit_logs;
    assert.deepEqual(more, []);
    assert.deepEqual([line.entityType, line.actionType, line.metadata, line.courseId, line.changedBy, line.changedByName], [entityType, actionType, metadata, 5, 'user_a', 'Signed In']);
    const isRemoval = actionType === 'delete';
    assert.deepEqual([line.previousVersion ?? null, line.newVersion ?? null], isRemoval ? ['1.4.2', version] : [null, null], one[0]);
    assert.deepEqual([store.tables.courses[0].version, body.courseVersion], [version, version], one[0]);
    if (isRemoval) assert.equal(line.entityId, entityType === 'module' ? 51 : 511);
  }
});
