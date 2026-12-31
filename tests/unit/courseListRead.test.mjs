// Run with: node --test tests/unit/courseListRead.test.mjs
// The course list sends what its screens read (issue #249): every course field (the courses table's
// CSV download writes each one), of a module its title and duration, of an activity its duration,
// of an instructor link only that it is there. The CSV stays the same. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, register } from 'node:module';
import { Prisma } from '@prisma/client';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const { toCSV } = createRequire(import.meta.url)('react-csv/lib/core');
let store;
useAsSharedClient(() => store);
const route = (await import('../../src/pages/api/courses/fetchCourses.js')).default;

function made() {
  const data = twoOrganizations();
  Object.assign(data.modules[0], { duration: 90, summary: 'A made-up summary.', content: '<p>Made-up content</p>', JSONContent: { blocks: ['made-up'] } });
  data.modules.push({ ...data.modules[0], id: 1712, title: 'Own second module', moduleOrder: 2, duration: null });
  data.activities.push({ ...data.activities[0], id: 1722, moduleId: 1712, duration: 30, ActivityOrder: 2, content: '<p>Made-up</p>' }, { ...data.activities[0], id: 1723, moduleId: 1712, duration: 15, ActivityOrder: 1 });
  return data;
}

async function list() {
  store = createSchemaDb(made());
  const res = await callRoute(route, 'GET', { orgContext: structuredClone(OWN_CONTEXT) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body).slice(0, 300));
  return res.body;
}

test('every course field, in the schema order; modules, activities and instructor links narrowed', async () => {
  const [course] = (await list()).filter((row) => row.id === 1701);
  const scalars = Prisma.dmmf.datamodel.models.find((m) => m.name === 'courses').fields.filter((f) => f.kind !== 'object').map((f) => f.name);
  assert.deepEqual(Object.keys(course), [...scalars, 'course_instructors', 'modules']);
  assert.deepEqual(course.course_instructors, [{ id: 1705 }], 'only that the link is there');
  assert.deepEqual(course.modules, [
    { title: 'Own module', duration: 90, activities: [{ duration: 60 }] },
    { title: 'Own second module', duration: null, activities: [{ duration: 15 }, { duration: 30 }] }
  ], 'module order, and activity order, kept');
});

test('no instructor record and no editor content leave the server', async () => {
  const text = JSON.stringify(await list());
  for (const word of ['@example.test', 'Own phone', 'Made-up content', 'made-up"', 'A made-up summary']) assert.ok(!text.includes(word), word);
});

test('the courses table\'s CSV download is the same as with the whole records', async () => {
  const narrow = await list();
  // The same courses read whole, as the list used to send them
  const whole = await store.db.courses.findMany({ where: { isActive: true, sub_organizationId: { in: OWN_CONTEXT.subOrganizationIds } }, include: { course_instructors: { include: { instructor: true } }, modules: { orderBy: { moduleOrder: 'asc' }, include: { activities: { orderBy: { ActivityOrder: 'asc' } } } } } });
  const csv = (rows) => toCSV(JSON.parse(JSON.stringify(rows)));
  assert.equal(csv(narrow), csv(whole));
  assert.match(csv(narrow), /"\[object Object\],\[object Object\]"/, 'one entry per module, as before');
});
