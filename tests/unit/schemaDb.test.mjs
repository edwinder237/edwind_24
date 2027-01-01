// Run with: node --test tests/unit/schemaDb.test.mjs
// The stand-in database itself: it applies filters the way the routes rely on, and refuses
// what it does not understand instead of ignoring it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSchemaDb, withDefaults } from '../helpers/schemaDb.mjs';

const seed = () => createSchemaDb({
  projects: [{ id: 1, title: 'One', sub_organizationId: 1 }, { id: 2, title: 'Two', sub_organizationId: 9 }],
  events: [{ id: 11, projectId: 1, title: 'b' }, { id: 12, projectId: 1, title: 'a' }, { id: 21, projectId: 2, title: 'c' }],
  courses: [{ id: 5, title: 'Course', sub_organizationId: 9 }],
  modules: [{ id: 51, courseId: 5, title: 'Module' }],
  event_module_progress: [{ id: 1, eventId: 11, moduleId: 51, completed: true }]
});

test('filters go through relations in both directions', async () => {
  const { db } = seed();
  const ids = (rows) => rows.map((row) => row.id);
  assert.deepEqual(ids(await db.events.findMany({ where: { project: { sub_organizationId: { in: [1] } } } })), [11, 12]);
  assert.deepEqual(ids(await db.projects.findMany({ where: { events: { some: { title: 'c' } } } })), [2]);
  assert.deepEqual(ids(await db.projects.findMany({ where: { events: { none: { title: 'c' } } } })), [1]);
  assert.deepEqual(ids(await db.events.findMany({ where: { OR: [{ id: 21 }, { title: { in: ['a'] } }], NOT: { id: 21 } } })), [12]);
});

test('select, include with where, order and counts', async () => {
  const { db } = seed();
  assert.deepEqual(await db.projects.findUnique({ where: { id: 1 }, select: { title: true, events: { where: { title: { not: 'b' } }, select: { id: true } } } }), { title: 'One', events: [{ id: 12 }] });
  assert.deepEqual((await db.projects.findFirst({ where: { id: 1 }, include: { events: { orderBy: { title: 'asc' } } } })).events.map((e) => e.title), ['a', 'b']);
  assert.deepEqual((await db.events.findMany({ orderBy: [{ project: { title: 'desc' } }, { title: 'asc' }], select: { id: true } })).map((e) => e.id), [21, 12, 11]);
  assert.deepEqual((await db.projects.findFirst({ where: { id: 1 }, select: { _count: { select: { events: { where: { title: 'a' } } } } } }))._count, { events: 1 });
});

test('writes use compound keys, defaults and unique rules', async () => {
  const { db, tables } = seed();
  const key = { eventId_moduleId: { eventId: 11, moduleId: 51 } };
  await db.event_module_progress.upsert({ where: key, update: { completed: false }, create: { eventId: 11, moduleId: 51 } });
  assert.deepEqual([tables.event_module_progress.length, tables.event_module_progress[0].completed], [1, false]);
  assert.equal((await db.event_module_progress.create({ data: { eventId: 12, moduleId: 51 } })).completed, false);
  await assert.rejects(db.event_module_progress.create({ data: { eventId: 12, moduleId: 51 } }), { code: 'P2002' });
  await assert.rejects(db.events.update({ where: { id: 999 }, data: { title: 'x' } }), { code: 'P2025' });
  // A Json default is its value, as the database gives it back: a list, not the text "[]"
  assert.deepEqual([withDefaults('project_needs_analysis', [{ id: 1 }])[0].rootCauses, (await db.project_needs_analysis.create({ data: { projectId: 2 } })).successMetrics], [[], []]);
});

test('a failed transaction leaves nothing behind', async () => {
  const { db, tables } = seed();
  await assert.rejects(db.$transaction(async (tx) => {
    await tx.events.deleteMany({ where: { projectId: 1 } });
    throw new Error('stop');
  }), /stop/);
  assert.equal(tables.events.length, 3);
});

test('records made together: lists, one of its kind, and one that it points at', async () => {
  const store = createSchemaDb({ instructors: [{ id: 5, firstName: 'I', lastName: 'One' }] });
  const { id } = await store.db.projects.create({
    data: { title: 'New', cuid: 'n', project_settings: { create: { createdBy: 'x' } }, project_instructors: { create: [{ instructorId: 5 }] }, project_curriculums: { create: [{ curriculum: { create: { title: 'Its own', curriculum_courses: { create: [{ courseId: 7 }] } } } }] } },
    select: { id: true }
  });
  const { project_settings: [settings], project_instructors: [link], project_curriculums: [own], curriculums: [curriculum], curriculum_courses: [course] } = store.tables;
  assert.deepEqual([settings.projectId, settings.startOfDayTime, link.projectId, own.projectId, own.curriculumId, course.curriculumId, curriculum.title], [id, '09:00', id, id, curriculum.id, curriculum.id, 'Its own']);
  await assert.rejects(store.db.projects.create({ data: { title: 'Two', cuid: 't', project_instructors: { create: [{ instructorId: 5 }], connect: { id: 1 } } } }), /unsupported write/);
});

test('what it does not know is refused', async () => {
  const { db } = seed();
  await assert.rejects(db.events.findMany({ where: { nope: 1 } }), /no field "nope"/);
  await assert.rejects(db.events.findMany({ where: { title: { search: 'a' } } }), /unsupported filter/);
  await assert.rejects(db.events.create({ data: { title: 'x', project: { upsert: {} } } }), /unsupported write/);
  assert.throws(() => createSchemaDb({ nothing: [] }), /no model/);
  assert.throws(() => createSchemaDb({ events: [{ id: 1, project: {} }] }), /is a relation/);
});
