// Run with: node --test tests/unit/courseDelete.test.mjs
// Deleting a course: refused while anything uses it, with a reason the caller can act on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);

const REMOVE_FIRST = /used in curriculums or scheduled events\. Please remove these associations first/;
const IN_USE = 'This course is still in use and can\'t be deleted.';
const event = (id, projectId) => ({ id, projectId, courseId: 5, title: `Event ${id}` });
const link = (id, curriculumId) => ({ id, curriculumId, courseId: 5 });

async function remove({ events = [], curriculum_courses = [] } = {}, id = '5') {
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Project A', sub_organizationId: 1 }, { id: 90, title: 'Project B', sub_organizationId: 9 }],
    curriculums: [{ id: 20, title: 'Curriculum A', sub_organizationId: 1 }, { id: 92, title: 'Curriculum B', sub_organizationId: 9 }],
    courses: [{ id: 5, title: 'Course A', sub_organizationId: 1, deletedAt: null }, { id: 95, title: 'Course B', sub_organizationId: 9, deletedAt: null }],
    events,
    curriculum_courses
  });
  const route = (await import('../../src/pages/api/courses/deleteCourse.js')).default;
  const { statusCode, body } = await callRoute(route, 'DELETE', { query: { id }, orgContext: { userId: 'user_a', subOrganizationIds: [1, 2] } });
  return { statusCode, message: body.message, deleted: store.tables.courses.filter((course) => course.deletedAt).map((course) => course.id) };
}

test('an unused course is deleted', async () => {
  const { statusCode, deleted } = await remove();
  assert.deepEqual([statusCode, deleted], [200, [5]]);
});

test('used by own events or curriculums: refused, and the message says what to remove', async () => {
  for (const uses of [{ events: [event(1, 10)] }, { curriculum_courses: [link(1, 20)] }, { events: [event(1, 90), event(2, 10)] }, { curriculum_courses: [link(1, 92), link(2, 20)] }]) {
    const { statusCode, message, deleted } = await remove(uses);
    assert.deepEqual([statusCode, deleted], [400, []]);
    assert.match(message, REMOVE_FIRST);
  }
});

test('used only where the caller cannot look: still refused, with nothing about where', async () => {
  for (const uses of [{ events: [event(1, 90)] }, { curriculum_courses: [link(1, 92)] }, { events: [event(1, 90), event(2, 90)], curriculum_courses: [link(1, 92)] }]) {
    assert.deepEqual(await remove(uses), { statusCode: 400, message: IN_USE, deleted: [] });
  }
});

test('the course of another organization is not found', async () => {
  const { statusCode, deleted } = await remove({}, '95');
  assert.deepEqual([statusCode, deleted], [404, []]);
});
