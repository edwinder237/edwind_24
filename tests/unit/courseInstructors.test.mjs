// Run with: node --test tests/unit/courseInstructors.test.mjs
// The instructors of a course are the organization's own. An older link may still lead to another one's: that one isn't shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', permissions: [] };
let store;
useAsSharedClient(() => store);
test.beforeEach(() => {
  store = createSchemaDb({
    courses: [{ id: 5, title: 'Course', sub_organizationId: 1 }, { id: 90, title: 'Other', sub_organizationId: 3 }],
    instructors: [{ id: 1, firstName: 'Own', sub_organizationId: 1 }, { id: 2, firstName: 'Second', sub_organizationId: 1 }, { id: 9, firstName: 'Not theirs', email: 'x@example.test', sub_organizationId: 3 }],
    course_instructors: [{ id: 11, courseId: 5, instructorId: 1, role: 'lead' }, { id: 19, courseId: 5, instructorId: 9, role: 'lead' }],
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }],
    project_instructors: [{ id: 21, projectId: 10, instructorId: 9, instructorType: 'main' }],
  });
});

const call = async (method, body, courseId = '5') => callRoute((await import('../../src/pages/api/courses/instructors.js')).default, method, { orgContext: A, query: { courseId }, ...(body && { body }) });

test('the list, a new one, a role and taking one out', async () => {
  const ids = async () => (await call('GET')).body.instructors.map(({ instructor }) => instructor.firstName);
  assert.deepEqual(await ids(), ['Own'], 'not the other organization\'s');
  const added = await call('POST', { instructorId: 2, role: 'assistant' });
  assert.deepEqual([added.statusCode, added.body.courseInstructor.instructor.firstName], [201, 'Second']);
  assert.equal((await call('POST', { instructorId: 2 })).statusCode, 400, 'twice');
  const changed = await call('PUT', { instructorId: 2, role: 'lead' });
  assert.deepEqual([changed.statusCode, changed.body.courseInstructor.role], [200, 'lead']);
  assert.equal((await call('DELETE', { instructorId: 1 })).statusCode, 200);
  assert.deepEqual(await ids(), ['Second']);
});

test('another organization\'s instructor or course: refused, nothing saved and nothing said of them', async () => {
  // createHandler answers P2025 with 404
  await assert.rejects(call('PUT', { instructorId: 9, role: 'assistant' }), { code: 'P2025' });
  for (const [method, body, courseId] of [['POST', { instructorId: 9 }], ['GET', null, '90'], ['POST', { instructorId: 1 }, '90'], ['DELETE', { instructorId: 1 }, '90']]) {
    const { statusCode, body: answer } = await call(method, body, courseId);
    assert.equal(statusCode, 404, method);
    assert.doesNotMatch(JSON.stringify(answer), /Not theirs|example\.test/);
  }
  assert.deepEqual(store.writes, []);
});

test('in a project a visiting instructor stays', async () => {
  const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
  const db = createScopedDb({ userId: 'user_a', subOrganizationIds: [1] });
  const [link] = await db.project_instructors.findMany({ where: { projectId: 10 }, include: { instructor: true } });
  assert.equal(link.instructor.firstName, 'Not theirs');
});
