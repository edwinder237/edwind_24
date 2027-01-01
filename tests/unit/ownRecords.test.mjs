// Run with: node --test tests/unit/ownRecords.test.mjs
// req.db (src/lib/api/scopedDb.js): whatever is asked, for every model, it reaches the own organization's records only.
// That it changes nothing for the routes on normal data is in otherOrganization.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, register } from 'node:module';
import { createSchemaDb, linksOf, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { OWN_CONTEXT, SHIFT, twinOf, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const { Prisma } = createRequire(import.meta.url)('@prisma/client');
let store;
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const { hasOwner, ownQuery } = await import('../../src/lib/prisma/ownRecords.js');
const { OTHER_OWNERS, OWNED_ALSO_THROUGH, OWNED_THROUGH, TENANCY_FIELDS } = await import('../../src/lib/prisma/tenancy.js');

let db;
let warned;
test.beforeEach((t) => {
  warned = [];
  t.mock.method(console, 'warn', (line) => warned.push(line));
  store = createSchemaDb(twoOrganizations());
  db = createScopedDb(OWN_CONTEXT);
});
const isForeign = (id) => String(id).startsWith('foreign') || (typeof id === 'number' && id > SHIFT);
const rows = (model) => store.tables[model] ?? [];
const MODELS = Object.keys(twoOrganizations()).filter(hasOwner);
const notFound = { statusCode: 404 };
/** One of the own rows is given the other organization's record in this field */
const mix = (model, field) => { const row = rows(model).find((one) => twinOf(one[field]) !== undefined); row[field] = twinOf(row[field]); return row; };
const everything = () => JSON.stringify(store.tables);

test('every kind of record: the own ones are found, listed, counted, changed and deleted, another organization\'s never', async () => {
  assert.ok(MODELS.length >= 60, `${MODELS.length} models have rows`);
  for (const model of MODELS) {
    store = createSchemaDb(twoOrganizations());
    const [own, foreign] = [rows(model).find(({ id }) => !isForeign(id)), rows(model).find(({ id }) => isForeign(id))];
    const all = await db[model].findMany();
    assert.ok(all.some(({ id }) => id === own.id) && !all.some(({ id }) => isForeign(id)), `${model}: the list`);
    assert.equal(await db[model].count(), all.length, model);
    for (const ask of ['findFirst', 'findUnique']) {
      assert.equal((await db[model][ask]({ where: { id: own.id } })).id, own.id, `${model}.${ask}`);
      assert.equal(await db[model][ask]({ where: { id: foreign.id } }), null, `${model}.${ask}`);
    }
    // However the question is put
    for (const where of [{ OR: [{ id: foreign.id }, { id: own.id }] }, { NOT: { id: own.id } }, { AND: [{ id: foreign.id }] }]) assert.ok(!(await db[model].findMany({ where })).some(({ id }) => isForeign(id)), model);

    const before = everything();
    await assert.rejects(async () => db[model].update({ where: { id: foreign.id }, data: {} }), { code: 'P2025' }, model);
    await assert.rejects(async () => db[model].delete({ where: { id: foreign.id } }), { code: 'P2025' }, model);
    assert.equal((await db[model].updateMany({ where: { id: foreign.id }, data: {} })).count, 0, model);
    assert.equal((await db[model].deleteMany({ where: { id: foreign.id } })).count, 0, model);
    assert.equal(everything(), before, model);

    assert.equal((await db[model].update({ where: { id: own.id }, data: {} })).id, own.id, model);
    const foreignOnes = rows(model).filter(({ id }) => isForeign(id)).length;
    await db[model].deleteMany();
    assert.deepEqual([rows(model).filter(({ id }) => !isForeign(id)).length, rows(model).filter(({ id }) => isForeign(id)).length], [0, foreignOnes], `${model}: all own ones, and no other`);
  }
});

test('a sub-organization that the question chooses stays chosen, in req.db and in the older helpers', async () => {
  const helpers = await import('../../src/lib/prisma/scopedQueries.js');
  let models = 0;
  for (const [model, field] of Object.entries(TENANCY_FIELDS).filter(([name]) => hasOwner(name) && name !== 'user')) {
    store = createSchemaDb(twoOrganizations());
    const row = rows(model).find(({ id }) => !isForeign(id));
    if (!row) continue;
    models += 1;
    store.tables[model] = [{ ...row, id: 1, [field]: 1001 }, { ...row, id: 2, [field]: 1002 }, { ...row, id: 3, [field]: 1002 + SHIFT }];
    const ids = (found) => found.map(({ id }) => id);
    for (const [chosen, expected] of [[1001, [1]], [1002, [2]], [1002 + SHIFT, []], [{ in: [1002, 1002 + SHIFT] }, [2]], [{ not: 1001 }, [2]], [undefined, [1, 2]]]) {
      const where = { [field]: chosen };
      const what = `${model} ${JSON.stringify(chosen)}`;
      assert.deepEqual(ids(await db[model].findMany({ where })), expected, what);
      assert.deepEqual(ids(await helpers.scopedFindMany(OWN_CONTEXT, model, { where })), expected, what);
      assert.equal((await db[model].findFirst({ where }))?.id, expected[0], what);
      assert.equal(await db[model].count({ where }), expected.length, what);
    }
    await db[model].deleteMany({ where: { [field]: 1002 } });
    assert.ok(ids(rows(model).filter((one) => !one.deletedAt)).includes(1) && ids(rows(model)).includes(3), `${model}: only the chosen one`);
  }
  assert.ok(models >= 9, `${models} models`);
});

test('a new record and a changed link point to own records only, whichever link it is', async () => {
  let links = 0;
  for (const model of MODELS) {
    for (const [field, other] of linksOf(model)) {
      const own = rows(model).find((row) => !isForeign(row.id) && twinOf(row[field]) !== undefined);
      if (!own || !(hasOwner(other) || other === 'sub_organizations')) continue;
      links += 1;
      const before = everything();
      const data = { ...own, id: undefined, [field]: twinOf(own[field]) };
      for (const people of ['CreatedBy', 'integrationId']) delete data[people]; // the route looks a person up
      const isRefused = (error) => [400, 404].includes(error.statusCode);
      await assert.rejects(async () => db[model].create({ data }), isRefused, `${model}.${field} create`);
      for (const ask of ['createMany', 'createManyAndReturn']) await assert.rejects(async () => db[model][ask]({ data: [data] }), isRefused, `${model}.${field} ${ask}`);
      for (const ask of ['update', 'updateMany']) await assert.rejects(async () => db[model][ask]({ where: { id: own.id }, data: { [field]: twinOf(own[field]) } }), isRefused, `${model}.${field} ${ask}`);
      await assert.rejects(async () => db[model].upsert({ where: { id: own.id }, create: data, update: {} }), isRefused, `${model}.${field} upsert`);
      assert.equal(everything(), before, `${model}.${field}`);
    }
  }
  assert.ok(links >= 70, `${links} links`);
  // "Make or change" checks both halves: the change alone too
  const before = everything();
  await assert.rejects(async () => db.groups.upsert({ where: { id: 1901 }, create: { projectId: 1301, groupName: 'x' }, update: { projectId: 1301 + SHIFT } }), notFound);
  assert.equal(everything(), before);
});

test('a score belongs to two parents, and both have to be own', async () => {
  // By itself, and in the list of either parent
  const lists = [['project_participants', 'participantId', 'assessment_scores', 'courseAssessmentId'], ['course_assessments', 'courseAssessmentId', 'participant_scores', 'participantId']];
  for (const [parent, key, list, other] of lists) {
    store = createSchemaDb(twoOrganizations());
    const score = rows('participant_assessment_scores').find(({ id }) => !isForeign(id));
    const listed = () => db[parent].findUnique({ where: { id: score[key] }, select: { [list]: { select: { id: true } }, _count: { select: { [list]: true } } } });
    assert.deepEqual(await listed(), { [list]: [{ id: score.id }], _count: { [list]: 1 } }, parent);
    score[other] = twinOf(score[other]);
    assert.equal(await db.participant_assessment_scores.findFirst({ where: { id: score.id } }), null);
    assert.deepEqual(await listed(), { [list]: [], _count: { [list]: 0 } }, parent);
  }
});

test('data that reaches another record than its own is refused; one link by its id is not', async () => {
  const before = everything();
  const group = { id: 1901 };
  for (const project of [{ create: { title: 'x' } }, { update: { title: 'x' } }, { connect: { id: 1301 }, update: {} }, { connectOrCreate: {} }, { connect: { cuid: 'x' } }, { connect: { id: 1301, title: 'x' } }, 5]) {
    await assert.rejects(async () => db.groups.update({ where: group, data: { project } }), { statusCode: 400 }, JSON.stringify(project));
  }
  await assert.rejects(async () => db.groups.update({ where: group, data: { projectId: { set: 1302 } } }), { statusCode: 400 });
  await assert.rejects(async () => db.projects.update({ where: { id: 1301 }, data: { groups: { deleteMany: {} } } }), { statusCode: 400 });
  await assert.rejects(async () => db.groups.update({ where: group, data: { project: { connect: { id: 1301 + SHIFT } } } }), notFound);
  await assert.rejects(async () => db.groups.update({ where: group }), { statusCode: 400 });
  assert.equal(everything(), before);
  assert.equal((await db.groups.update({ where: group, data: { project: { connect: { id: 1302 } } } })).projectId, 1302);
});

test('no write reaches another record through a link, whichever link it is and however it is written', async () => {
  const OPERATIONS = ['connect', 'connectOrCreate', 'set', 'create', 'createMany', 'upsert', 'update', 'updateMany', 'delete', 'deleteMany', 'disconnect'];
  let links = 0;
  for (const { name, fields } of Prisma.dmmf.datamodel.models) {
    const model = name[0].toLowerCase() + name.slice(1);
    if (!hasOwner(model)) continue;
    const before = everything();
    const own = rows(model).find(({ id }) => !isForeign(id)) ?? { id: 1 };
    for (const link of fields.filter(({ kind }) => kind === 'object')) {
      links += 1;
      for (const operation of OPERATIONS) {
        // One link by its number, to what the model points to itself: looked up first, or for a person refused with the reason
        const isLooked = operation === 'connect' && link.relationFromFields.length > 0;
        const other = link.type[0].toLowerCase() + link.type.slice(1);
        if (isLooked && OTHER_OWNERS[other] === OTHER_OWNERS.tags) continue; // the same for every organization
        const data = { [link.name]: { [operation]: { id: 999 } } };
        const isRefused = (error) => (isLooked ? [400, 404].includes(error.statusCode) || /Look them up/.test(error.message) : error.statusCode === 400);
        const what = `${model}.${link.name} ${operation}`;
        await assert.rejects(async () => db[model].create({ data }), isRefused, `${what} create`);
        await assert.rejects(async () => db[model].createMany({ data: [data] }), isRefused, `${what} createMany`);
        await assert.rejects(async () => db[model].update({ where: { id: own.id }, data }), isRefused, `${what} update`);
        await assert.rejects(async () => db[model].updateMany({ where: {}, data }), isRefused, `${what} updateMany`);
        await assert.rejects(async () => db[model].upsert({ where: { id: own.id }, create: {}, update: data }), isRefused, `${what} upsert`);
      }
    }
    assert.equal(everything(), before, model);
  }
  assert.ok(links >= 150, `${links} links`);
});

test('text, dates, lists and free-form fields are written as they are, whatever is in them', async () => {
  const values = { title: 'x', summary: null, startDate: new Date(), published: true, tags: { create: 'a tag called create' }, location: [{ connect: 1 }] };
  const changed = await db.projects.update({ where: { id: 1301 }, data: { ...values, language: undefined } });
  assert.deepEqual(Object.fromEntries(Object.keys(values).map((name) => [name, changed[name]])), values);
  assert.deepEqual((await db.instructors.update({ where: { id: 1501 }, data: { expertise: ['a', 'b'] } })).expertise, ['a', 'b']);
});

test('links in an answer: another organization\'s are left out of lists, and empty where they may be', async () => {
  const event = mix('events', 'courseId');
  assert.equal((await db.events.findFirst({ where: { id: event.id }, include: { course: true } })).course, null);

  const member = mix('group_participants', 'participantId');
  const inGroup = async () => (await db.groups.findFirst({ where: { id: member.groupId }, include: { participants: { include: { participant: true } } } })).participants;
  assert.ok(!(await inGroup()).some(({ id }) => id === member.id), 'its enrolment is always there, so the membership goes');
  assert.equal(await db.group_participants.findFirst({ where: { id: member.id }, include: { participant: true } }), null);
  assert.ok(await db.group_participants.findFirst({ where: { id: member.id } }), 'without the link the record is one\'s own group\'s');

  // Two steps down, and in a count
  const courses = await db.courses.findMany({ include: { events: true, _count: { select: { events: true } } } });
  const moved = rows('events').find(({ projectId, courseId }) => isForeign(projectId) && isForeign(courseId));
  moved.courseId = courses[0].id;
  const again = (await db.courses.findMany({ include: { events: true, _count: { select: { events: true } } } }))[0];
  assert.deepEqual([again.events.length, again._count.events], [courses[0].events.length, courses[0]._count.events]);
  assert.throws(() => db.courses.findMany({ include: { _count: true } }), /Say what to count/);
});

test('a visitor in an own project stays, with the name, and without what hangs under them elsewhere', async () => {
  const enrolment = mix('project_participants', 'participantId');
  const logins = rows('toolAccesses').filter(({ participantId }) => participantId === enrolment.participantId);
  assert.ok(logins.length > 0);
  const { participant } = await db.project_participants.findFirst({ where: { id: enrolment.id }, include: { participant: { include: { toolAccesses: true, role: true } } } });
  assert.deepEqual([participant.id, participant.toolAccesses, participant.role], [enrolment.participantId, [], null]);
  const teacher = mix('event_instructors', 'instructorId');
  assert.equal((await db.event_instructors.findFirst({ where: { id: teacher.id }, include: { instructor: true } })).instructor.id, teacher.instructorId);
});

test('a deleted record can\'t be changed or deleted again, unless the question is about deleted ones', async () => {
  rows('projects').find(({ id }) => id === 1301).deletedAt = new Date(0);
  await assert.rejects(async () => db.projects.update({ where: { id: 1301 }, data: { title: 'x' } }), { code: 'P2025' });
  assert.equal((await db.projects.update({ where: { id: 1301, deletedAt: { not: null } }, data: { deletedAt: null } })).id, 1301);
  // What the caller says about deletedAt stays where the client looks for it
  assert.deepEqual(ownQuery('projects', 'findMany', { where: { deletedAt: {} } }, [1]).args.where, { deletedAt: {}, AND: [{ sub_organizationId: { in: [1] } }] });
});

/** The project, session or course that a record of this model is a part of, by way of others */
const wholesOf = (model) => [OWNED_THROUGH[model], OWNED_ALSO_THROUGH[model]].filter(Boolean).flatMap((name) => {
  const { type } = Prisma.dmmf.datamodel.models.find((one) => one.name.toLowerCase() === model.toLowerCase()).fields.find((field) => field.name === name);
  return [...(['projects', 'events', 'courses'].includes(type) ? [type] : []), ...wholesOf(type)];
});

test('what is a part of a deleted project, session or course isn\'t found by its number, changed or deleted. In a list it stays', async () => {
  const parts = MODELS.flatMap((model) => [...new Set(wholesOf(model))].map((whole) => [model, whole]));
  assert.ok(parts.length >= 40, `${parts.length} ways`);
  for (const [model, whole] of parts) {
    store = createSchemaDb(twoOrganizations());
    const listed = await db[model].findMany();
    for (const row of rows(whole)) row.deletedAt = new Date(0);
    const [{ id }] = listed;
    const what = `${model}, when the ${whole} are deleted`;
    for (const ask of ['findUnique', 'findFirst']) assert.equal(await db[model][ask]({ where: { id } }), null, `${what}: ${ask}`);
    for (const change of [() => db[model].update({ where: { id }, data: {} }), () => db[model].delete({ where: { id } })]) await assert.rejects(async () => change(), { code: 'P2025' }, what);
    const isKept = model === 'events'; // its own mark hides it
    assert.equal((await db[model].findMany()).length, isKept && whole === 'events' ? 0 : listed.length, `${what}: the list`);
    assert.equal(await db[model].count({ where: { id: { in: [id] } } }), 1, `${what}: in a list of numbers`);
  }
});

test('a part of a deleted one is found when the question says so, at every step up', async () => {
  rows('projects').find(({ id }) => id === 1301).deletedAt = new Date(0);
  const event = rows('events').find(({ projectId }) => projectId === 1301);
  const link = rows('event_groups').find(({ eventsId }) => eventsId === event.id);
  const found = async (model, where) => Boolean(await db[model].findFirst({ where }));
  assert.deepEqual([await found('events', { id: event.id }), await found('events', { id: event.id, project: { deletedAt: {} } })], [false, true]);
  assert.deepEqual([await found('event_groups', { id: link.id }), await found('event_groups', { id: link.id, event: { project: { deletedAt: {} } } })], [false, true]);
  event.deletedAt = new Date(0);
  assert.equal(await found('event_groups', { id: link.id, event: { project: { deletedAt: {} } } }), false, 'the session is deleted too');
  assert.equal(await found('event_groups', { id: link.id, event: { deletedAt: { not: null }, project: { deletedAt: {} } } }), true);
  assert.equal((await db.groups.update({ where: { id: 1901, project: { deletedAt: { not: null } } }, data: { groupName: 'New' } })).groupName, 'New');
  // It still has to be one's own
  for (const row of rows('projects')) row.deletedAt = new Date(0);
  const foreign = rows('groups').find(({ id }) => isForeign(id));
  assert.equal(await found('groups', { id: foreign.id, project: { deletedAt: {} } }), false);
});

test('the scores of a person stay with them when the course is deleted, also as a list below their enrolment', async () => {
  const [score] = await db.participant_assessment_scores.findMany();
  for (const row of rows('courses')) row.deletedAt = new Date(0);
  assert.ok((await db.participant_assessment_scores.findMany()).some(({ id }) => id === score.id));
  const enrolment = await db.project_participants.findUnique({ where: { id: score.participantId }, include: { assessment_scores: true, _count: { select: { assessment_scores: true } } } });
  assert.ok(enrolment.assessment_scores.some(({ id }) => id === score.id));
  assert.equal(enrolment._count.assessment_scores, enrolment.assessment_scores.length);
});

test('a client\'s room stays when the client is deleted: the list shows it, and sessions are in it', async () => {
  for (const row of rows('training_recipients')) row.deletedAt = new Date(0);
  const [{ id }] = await db.rooms.findMany();
  assert.equal((await db.rooms.findUnique({ where: { id } })).id, id);
  assert.equal((await db.rooms.update({ where: { id }, data: { name: 'New' } })).name, 'New');
});

test('a new record goes into the selected sub-organization, and into none of somebody else\'s', async () => {
  const { sub_organizationId } = await db.topics.create({ data: { title: 'New', createdBy: 'x' } });
  assert.ok(OWN_CONTEXT.subOrganizationIds.includes(sub_organizationId));
  const nowhere = createScopedDb({ ...OWN_CONTEXT, subOrganizationIds: [] });
  await assert.rejects(async () => nowhere.topics.create({ data: { title: 'New', createdBy: 'x' } }), { statusCode: 400 });
  assert.deepEqual(await nowhere.projects.findMany(), []);
  assert.throws(() => createScopedDb({}).projects, { statusCode: 400 });
});

test('"make or change" by the parent goes to the database as one step, by anything else with the filter', async () => {
  const asked = [];
  store.db.project_settings.upsert = async (args) => asked.push(args.where);
  store.db.groups.upsert = async (args) => asked.push(args.where);
  await db.project_settings.upsert({ where: { projectId: 1301 }, create: { projectId: 1301 }, update: {} });
  await db.groups.upsert({ where: { id: 1901 }, create: { projectId: 1301, groupName: 'x' }, update: {} });
  assert.deepEqual(asked, [{ projectId: 1301 }, { id: 1901, AND: [{ project: { sub_organizationId: { in: OWN_CONTEXT.subOrganizationIds }, deletedAt: null } }] }]);
  await assert.rejects(async () => db.project_settings.upsert({ where: { projectId: 1301 + SHIFT }, create: { projectId: 1301 + SHIFT }, update: {} }), notFound);
});

test('"make or change" goes without the filter only where the question itself names the parent', async () => {
  const own = rows('group_curriculums').find(({ id }) => !isForeign(id));
  const foreign = rows('group_curriculums').find(({ id }) => isForeign(id));
  const { groupId, curriculumId } = own;
  const create = { groupId, curriculumId };
  const before = everything();
  for (const aside of [{ NOT: { groupId } }, { AND: { groupId } }, { OR: { groupId } }, { AND: [{ groupId }] }, { OR: [{ groupId }, { id: foreign.id }] }, { group: { groupId } }]) {
    const asked = [];
    const { upsert } = store.db.group_curriculums;
    store.db.group_curriculums.upsert = async (args) => { asked.push(args.where); };
    await db.group_curriculums.upsert({ where: { id: foreign.id, ...aside }, create, update: { isActive: false } });
    store.db.group_curriculums.upsert = upsert;
    assert.deepEqual(asked[0].AND.at(-1), ownQuery('group_curriculums', 'update', { where: { id: 1 } }, OWN_CONTEXT.subOrganizationIds).args.where.AND[0], JSON.stringify(aside));
  }
  // The row of another organization, with its number: not found, so a new one would be made, which is there already
  await assert.rejects(async () => db.group_curriculums.upsert({ where: { id: foreign.id, NOT: { groupId } }, create, update: { isActive: false } }), { code: 'P2002' });
  assert.equal(everything(), before);
  // With two parents, both have to be named
  const asked = [];
  store.db.participant_assessment_scores.upsert = async (args) => { asked.push('AND' in args.where); };
  const { participantId, courseAssessmentId } = rows('participant_assessment_scores').find(({ id }) => !isForeign(id));
  for (const where of [{ id: 1, participantId }, { id: 1, courseAssessmentId }, { id: 1, participantId, courseAssessmentId }]) await db.participant_assessment_scores.upsert({ where, create: { participantId, courseAssessmentId }, update: {} });
  assert.deepEqual(asked, [true, true, false]);
  // By the key of both, as the routes ask
  await db.group_curriculums.upsert({ where: { groupId_curriculumId: create }, create, update: { isActive: false } });
  assert.equal(rows('group_curriculums').find(({ id }) => id === own.id).isActive, false);
});

test('whose a record is can\'t be said to be somebody else\'s, in every model with that field', async () => {
  const models = Object.entries(TENANCY_FIELDS).filter(([model]) => hasOwner(model));
  assert.ok(models.some(([model]) => model === 'email_logs') && models.some(([model]) => model === 'participants'));
  for (const [model, field] of models) {
    const own = rows(model).find(({ id }) => !isForeign(id)) ?? { id: 1 };
    const before = everything();
    for (const value of [1001 + SHIFT, 999, null, { set: 1001 }]) {
      const data = { [field]: value };
      const isRefused = (error) => [400, 403].includes(error.statusCode);
      const what = `${model}.${field} ${JSON.stringify(value)}`;
      if (value !== null) { // a new one without it goes into the selected sub-organization
        await assert.rejects(async () => db[model].create({ data }), isRefused, `${what} create`);
        await assert.rejects(async () => db[model].createMany({ data: [{}, data] }), isRefused, `${what} createMany`);
        await assert.rejects(async () => db[model].upsert({ where: { id: own.id }, create: data, update: {} }), isRefused, `${what} upsert, a new one`);
      }
      await assert.rejects(async () => db[model].upsert({ where: { id: own.id }, create: {}, update: data }), isRefused, `${what} upsert, a change`);
      await assert.rejects(async () => db[model].update({ where: { id: own.id }, data }), isRefused, `${what} update`);
      await assert.rejects(async () => db[model].updateMany({ where: {}, data }), isRefused, `${what} updateMany`);
    }
    assert.equal(everything(), before, model);
  }
});

test('in a transaction: the same filter, and every check is part of it', async () => {
  const all = stepsOfTransactions(store.db);
  await db.$transaction(async (tx) => {
    const project = await tx.projects.create({ data: { title: 'Made in here', CreatedBy: undefined } });
    await tx.groups.create({ data: { groupName: 'New', projectId: project.id } });
    assert.equal(await tx.projects.findFirst({ where: { id: 1301 + SHIFT } }), null);
    assert.ok(tx.$raw.projects && tx.$raw !== db.$raw, 'its own client');
  });
  assert.deepEqual(all[0].map(([what]) => what), ['projects.create', 'projects.count', 'groups.create', 'projects.findFirst'], 'the new project is seen, so the group is made');
  await assert.rejects(db.$transaction(async (tx) => {
    await tx.groups.update({ where: { id: 1901 }, data: { groupName: 'Taken back' } });
    await tx.groups.create({ data: { groupName: 'x', projectId: 1301 + SHIFT } });
  }), notFound);
  assert.notEqual(rows('groups').find(({ id }) => id === 1901).groupName, 'Taken back');
});

test('a list of steps: those with nothing to check. Any other is refused before one of them has run', async () => {
  const before = everything();
  const rename = () => db.groups.update({ where: { id: 1901 }, data: { groupName: 'In a list' } });
  assert.throws(() => db.$transaction([db.groups.count(), db.groups.create({ data: { groupName: 'x', projectId: 1301 } })]), /can't be in a list/);
  await new Promise(setImmediate);
  assert.equal(everything(), before);
  await db.$transaction([rename(), db.groups.count()]);
  assert.notEqual(everything(), before);
});

test('refused, with the reason: what belongs to no sub-organization', () => {
  for (const [model, reason] of Object.entries(OTHER_OWNERS)) assert.throws(() => db[model], { message: `req.db can't tell whose a record of "${model}" is: ${reason}. Check it, then use req.db.$raw.${model}.` });
  assert.throws(() => db.projects.update({ where: { id: 1301 }, data: { CreatedBy: 'foreign-user' } }), /can't check the person in projects.CreatedBy/);
  assert.throws(() => db.projects.findMany({ include: { made_up: true } }), /has no field/);
  assert.deepEqual([db.made_up, db.then, db.$queryRaw, db.toString], [undefined, undefined, undefined, undefined]);
  assert.equal(Object.keys(OWNED_THROUGH).every(hasOwner), true);
});

test('what a link leaves out is counted once, and only as a number', async () => {
  mix('group_curriculums', 'curriculumId');
  const ask = () => db.group_curriculums.findMany({ include: { curriculum: true } });
  const other = createScopedDb({ ...OWN_CONTEXT, subOrganizationIds: [...OWN_CONTEXT.subOrganizationIds, 999] });
  await other.group_curriculums.findMany({ include: { curriculum: true } });
  await ask();
  await ask();
  await new Promise(setImmediate);
  assert.deepEqual(warned.filter((line) => /999|own|foreign/i.test(line)), []);
  assert.ok(warned.includes('req.db leaves out 1 of group_curriculums, for group_curriculums.curriculum'), JSON.stringify(warned));
});
