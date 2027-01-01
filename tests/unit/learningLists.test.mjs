// Run with: node --test tests/unit/learningLists.test.mjs
// Curriculum course and topic lists, support activities and course audit
// history only reach the caller's organisation (A: sub-organisations 1, 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, callRoute, transaction } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder';

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

function buildDb() {
  const courseA = { id: 10, sub_organizationId: 1, title: 'Own', version: '1.0.0', modules: [] };
  const courseA2 = { id: 11, sub_organizationId: 2, title: 'Own 2', version: '1.0.0', modules: [] };
  const courseB = { id: 20, sub_organizationId: 3, title: 'Other', version: '1.0.0', modules: [] };
  const curriculumA = { id: 50, sub_organizationId: 1, title: 'Own' };
  const curriculumB = { id: 60, sub_organizationId: 3, title: 'Other' };
  const db = {
    courses: model([courseA, courseA2, courseB]),
    topics: model([{ id: 7, sub_organizationId: 2 }, { id: 8, sub_organizationId: 3 }]),
    curriculums: model([curriculumA, curriculumB]),
    curriculum_courses: model([]),
    curriculum_topics: model([]),
    subscriptions: model([]),
    projects: model([
      { id: 30, sub_organizationId: 1, project_curriculums: [{ curriculum: curriculumA }, { curriculum: curriculumB }] },
      { id: 40, sub_organizationId: 3, project_curriculums: [{ curriculum: curriculumB }] },
    ]),
    supportActivities: model([
      { id: 1, curriculumId: 50, curriculum: curriculumA, title: 'Own', isActive: true },
      { id: 2, curriculumId: 60, curriculum: curriculumB, title: 'Other', isActive: true },
    ]),
    course_audit_logs: model([
      { id: 1, courseId: 10, course: courseA, entityType: 'module', actionType: 'create' },
      { id: 2, courseId: 20, course: courseB, entityType: 'module', actionType: 'create' },
    ]),
  };
  // The full curriculum read back after saving
  const findCurriculum = db.curriculums.findUnique;
  db.curriculums.findUnique = async (args) => {
    const row = await findCurriculum(args);
    if (!row) return row;
    const links = db.curriculum_courses.rows.filter((l) => l.curriculumId === row.id);
    const topics = db.curriculum_topics.rows.filter((l) => l.curriculumId === row.id);
    return {
      ...row,
      curriculum_courses: links.map((l) => ({ course: db.courses.rows.find((c) => c.id === l.courseId) ?? { id: l.courseId, modules: [] } })),
      curriculum_topics: topics.map((l) => ({ topic: { id: l.topicId } })),
    };
  };
  db.$transaction = transaction(db);
  return db;
}

let db = buildDb();
globalThis.prisma = new Proxy({}, { get: (_, name) => db[name] });

const setIntervalBefore = globalThis.setInterval;
globalThis.setInterval = (...args) => setIntervalBefore(...args).unref();
const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const routes = {
  createCurriculum: await load('curriculums/createCurriculum.js'),
  updateCurriculum: await load('curriculums/updateCurriculum.js'),
  supportCreate: await load('supportActivities/create.js'),
  supportUpdate: await load('supportActivities/update.js'),
  supportDelete: await load('supportActivities/delete.js'),
  supportByCurriculum: await load('supportActivities/getByCurriculum.js'),
  supportByProject: await load('supportActivities/getByProject.js'),
  auditHistory: await load('courses/[courseId]/audit-history.js'),
};
globalThis.setInterval = setIntervalBefore;

const call = (route, method, args) => callRoute(routes[route], method, { orgContext: A, ...args });
const row = (table, id) => db[table].rows.find((r) => r.id === id);

test.beforeEach(() => {
  db = buildDb();
});

test('createCurriculum: every course and topic must be own, checked before anything is saved', async () => {
  for (const body of [
    { name: 'New', selectedCourses: [10, 20] },
    { name: 'New', selectedCourses: [10], selectedTopicIds: [7, 8] },
  ]) {
    assert.equal((await call('createCurriculum', 'POST', { body })).statusCode, 404, JSON.stringify(body));
  }
  assert.equal((await call('createCurriculum', 'POST', { body: { name: 'New', selectedCourses: ['10x'] } })).statusCode, 400);
  assert.equal(db.curriculums.rows.length, 2, 'no curriculum created');
  assert.equal(db.curriculum_courses.rows.length, 0, 'no link created');

  const own = await call('createCurriculum', 'POST', { body: { name: 'New', selectedCourses: ['10', 11, 10], selectedTopicIds: [7] } });
  assert.equal(own.statusCode, 201);
  assert.deepEqual(db.curriculum_courses.rows.map((l) => l.courseId), [10, 11], 'repeats once');
  assert.deepEqual(db.curriculum_topics.rows.map((l) => l.topicId), [7]);
});

test('updateCurriculum: own curriculum; new courses and topics must be own; linked ones are kept', async () => {
  assert.equal((await call('updateCurriculum', 'PUT', { body: { id: 60, name: 'X', selectedCourses: [20] } })).statusCode, 404);

  db.curriculum_courses.rows.push({ id: 1, curriculumId: 50, courseId: 10 });
  assert.equal((await call('updateCurriculum', 'PUT', { body: { id: 50, name: 'X', selectedCourses: [10, 20] } })).statusCode, 404);
  assert.equal((await call('updateCurriculum', 'PUT', { body: { id: 50, name: 'X', selectedCourses: [10], selectedTopicIds: [8] } })).statusCode, 404);
  assert.deepEqual(db.curriculum_courses.rows.map((l) => l.courseId), [10], 'links unchanged');
  assert.equal(row('curriculums', 50).title, 'Own', 'nothing changed');

  // A course linked before, no longer found (e.g. deleted since), is kept as it is
  db.curriculum_courses.rows.push({ id: 2, curriculumId: 50, courseId: 99 });
  const own = await call('updateCurriculum', 'PUT', { body: { id: '50', name: 'Renamed', selectedCourses: [99, 11], selectedTopicIds: [7] } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual(db.curriculum_courses.rows.map((l) => l.courseId).sort(), [11, 99]);
});

test('support activities: own curriculum only; author from the session', async () => {
  const created = await call('supportCreate', 'POST', { body: { title: 'New', curriculumId: 50, createdBy: 'someone-else' } });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.supportActivity.createdBy, 'user_a');
  const count = db.supportActivities.rows.length;
  assert.equal((await call('supportCreate', 'POST', { body: { title: 'New', curriculumId: 60 } })).statusCode, 404);
  assert.equal((await call('supportCreate', 'POST', { body: { title: 'New', curriculumId: '5O' } })).statusCode, 400);
  assert.equal(db.supportActivities.rows.length, count, 'nothing created');

  assert.equal((await call('supportUpdate', 'PUT', { body: { id: 2, title: 'X' } })).statusCode, 404);
  assert.equal(row('supportActivities', 2).title, 'Other', 'nothing changed');
  const updated = await call('supportUpdate', 'PUT', { body: { id: 1, title: 'Changed', updatedBy: 'someone-else' } });
  assert.equal(updated.statusCode, 200);
  assert.equal(row('supportActivities', 1).updatedBy, 'user_a');

  assert.equal((await call('supportDelete', 'DELETE', { body: { id: 2 } })).statusCode, 404);
  assert.equal(row('supportActivities', 2).isActive, true, 'not deleted');
  assert.equal((await call('supportDelete', 'DELETE', { body: { id: 1 } })).statusCode, 200);
});

test('support activity lists: own curriculum or project; another organisation\'s curriculum left out', async () => {
  assert.equal((await call('supportByCurriculum', 'POST', { body: { curriculumId: 60 } })).statusCode, 404);
  const own = await call('supportByCurriculum', 'POST', { body: { curriculumId: 50 } });
  assert.deepEqual(own.body.supportActivities.map((a) => a.id), [1]);

  assert.equal((await call('supportByProject', 'POST', { body: { projectId: 40 } })).statusCode, 404);
  const project = await call('supportByProject', 'POST', { body: { projectId: '30' } });
  assert.equal(project.statusCode, 200);
  assert.deepEqual(project.body.supportActivities.map((a) => a.id), [1], 'a linked curriculum of another organisation is left out');
});

test('course audit history: own course only; filters are plain values', async () => {
  // As the screen asks: the numbers as text, and a day at every digit that is typed
  for (const day of ['0002-01-01', '0202-01-01', '2026-12-31']) {
    const own = await call('auditHistory', 'GET', { query: { courseId: '10', limit: '20', offset: '0', startDate: day } });
    assert.deepEqual([own.statusCode, own.body.pagination.limit, own.body.pagination.offset], [200, 20, 0], day);
  }
  const own = await call('auditHistory', 'GET', { query: { courseId: '10' } });
  assert.deepEqual([own.body.history.map((h) => h.id), own.body.pagination.limit], [[1], 20]);
  for (const wrong of [{ entityType: ['module', 'activity'] }, { limit: '1000' }, { limit: '0' }, { offset: '-1' }, { endDate: 'yesterday' }]) {
    assert.equal((await call('auditHistory', 'GET', { query: { courseId: '10', ...wrong } })).statusCode, 400, JSON.stringify(wrong));
  }

  assert.equal((await call('auditHistory', 'GET', { query: { courseId: '20' } })).statusCode, 404);
  assert.equal((await call('auditHistory', 'GET', { query: { courseId: '10abc' } })).statusCode, 400);
});

// ---------- review follow-ups ----------

test('updateCurriculum: a failing step leaves the old links; nothing half-saved', async () => {
  db.curriculum_courses.rows.push({ id: 1, curriculumId: 50, courseId: 10 });
  db.curriculum_topics.rows.push({ id: 1, curriculumId: 50, topicId: 7 });
  // The course links are replaced, then the topic step fails
  db.curriculum_topics.createMany = async () => { throw new Error('stopped'); };
  await assert.rejects(call('updateCurriculum', 'PUT', { body: { id: 50, name: 'Renamed', selectedCourses: [11, 10], selectedTopicIds: [7] } }), /stopped/);
  assert.deepEqual(db.curriculum_courses.rows.map((l) => l.courseId), [10], 'old course links kept');
  assert.deepEqual(db.curriculum_topics.rows.map((l) => l.topicId), [7], 'old topic links kept');
  assert.equal(row('curriculums', 50).title, 'Own', 'name unchanged');
});

test('createCurriculum: a failing step leaves no curriculum and no links', async () => {
  db.curriculum_topics.createMany = async () => { throw new Error('stopped'); };
  await assert.rejects(call('createCurriculum', 'POST', { body: { name: 'New', selectedCourses: [10], selectedTopicIds: [7] } }), /stopped/);
  assert.equal(db.curriculums.rows.length, 2, 'no curriculum created');
  assert.equal(db.curriculum_courses.rows.length, 0, 'no link created');
});

test('updateCurriculum: a kept course of another organisation is answered by its id only', async () => {
  db.curriculum_courses.rows.push({ id: 1, curriculumId: 50, courseId: 20 });
  const res = await call('updateCurriculum', 'PUT', { body: { id: 50, name: 'Own', selectedCourses: [20, 10] } });
  assert.equal(res.statusCode, 200);
  const byId = Object.fromEntries(res.body.curriculum.courses.map((c) => [c.id, c]));
  assert.deepEqual(byId[20], { id: 20, modules: [] });
  assert.equal(byId[10].title, 'Own');
  assert.equal(byId[10].sub_organizationId, undefined, 'owner field not answered');
  assert.ok(!JSON.stringify(res.body).includes('"Other"'), 'no title of the other organisation\'s course anywhere');
});

test('createCurriculum and updateCurriculum: links saved in one statement per list, in the list\'s order', async () => {
  const calls = [];
  for (const table of ['curriculum_courses', 'curriculum_topics']) {
    const createMany = db[table].createMany;
    db[table].createMany = (args) => { calls.push([table, args.data.map((d) => d.courseId ?? d.topicId)]); return createMany(args); };
    db[table].create = async () => { throw new Error('one by one'); };
  }
  assert.equal((await call('createCurriculum', 'POST', { body: { name: 'New', selectedCourses: [11, 10], selectedTopicIds: [7] } })).statusCode, 201);
  assert.equal((await call('updateCurriculum', 'PUT', { body: { id: 50, name: 'Own', selectedCourses: [10, 11], selectedTopicIds: [7] } })).statusCode, 200);
  assert.deepEqual(calls, [
    ['curriculum_courses', [11, 10]], ['curriculum_topics', [7]],
    ['curriculum_courses', [10, 11]], ['curriculum_topics', [7]],
  ]);
});

test('createCurriculum: the plan\'s curriculum limit is enforced before anything is saved', async () => {
  // A subscription whose limit allows no more curriculums
  db.subscriptions.rows.push({ id: 1, organizationId: 'org-limited', planId: 'essential', customLimits: { maxCurriculums: 0 }, plan: {} });
  for (const table of ['sub_organizations', 'instructors', 'project_curriculums', 'training_recipients', 'project_participants', 'usage_logs']) {
    db[table] ||= model([]);
  }
  db.sub_organization_participant_role ||= model([]);
  db.usage_logs.aggregate = async () => ({ _count: { _all: 0 }, _sum: {} });
  const res = await callRoute(routes.createCurriculum, 'POST', {
    orgContext: { ...A, organizationId: 'org-limited' },
    body: { name: 'New', selectedCourses: [10] },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(db.curriculums.rows.length, 2, 'no curriculum created');
  assert.equal(db.curriculum_courses.rows.length, 0, 'no link created');
});
