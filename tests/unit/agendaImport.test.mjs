// Run with: node --test tests/unit/agendaImport.test.mjs
// The import of a training plan into the agenda: it answers with its result, and writes everything in one step.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, failingAt, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { callRoute } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const CONTEXT = { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1], permissions: [] };
const at = (day, time) => new Date(`2027-01-${String(day).padStart(2, '0')}T${time}:00Z`);
const PEOPLE = [{ id: 501, role: 61 }, { id: 502, role: 62 }, { id: 503, role: null }];

const HOURS = { startOfDayTime: '09:00', endOfDayTime: '17:00', lunchTime: '12:00-13:00', workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] };
let store;
let db;
/** A project with two groups, and a plan of one day: a welcome, a course for role 61, a course for everybody. */
function reset({ days = 1, groups = [[501, 502], [503]], events = [], settings = {} } = {}) {
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }, { id: 11, title: 'Second project', sub_organizationId: 1 }],
    project_settings: [10, 11].map((projectId) => ({
      id: projectId, projectId, startDate: at(4, '00:00'), endDate: at(29, '00:00'), ...HOURS, ...settings
    })),
    sub_organization_participant_role: [{ id: 61, title: 'Lead', sub_organizationId: 1 }, { id: 62, title: 'Coach', sub_organizationId: 1 }],
    participants: PEOPLE.map(({ id, role }) => ({ id: `p${id}`, firstName: 'A', lastName: 'Person', email: `p${id}@example.test`, sub_organization: 1, roleId: role })),
    project_participants: PEOPLE.map(({ id }) => ({ id, projectId: 10, participantId: `p${id}`, status: 'active' })),
    groups: [...groups.map((_, i) => ({ id: 21 + i, groupName: `Group ${i + 1}`, projectId: 10, chipColor: '#111111' })), { id: 29, groupName: 'Of the second project', projectId: 11, chipColor: '#111111' }],
    group_participants: groups.flatMap((people, i) => people.map((participantId) => ({ id: participantId, groupId: 21 + i, participantId }))),
    courses: [{ id: 5, title: 'Course five', sub_organizationId: 1, duration: 60 }, { id: 6, title: 'Course six', sub_organizationId: 1, duration: 60 }],
    course_participant_roles: [{ id: 1, courseId: 5, roleId: 61 }],
    modules: [{ id: 601, title: 'Module one', courseId: 6 }, { id: 602, title: 'Module two', courseId: 6 }],
    curriculums: [{ id: 41, title: 'Curriculum', sub_organizationId: 1 }],
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }, { id: 2, projectId: 11, curriculumId: 41 }],
    supportActivities: [{ id: 7, title: 'Welcome', curriculumId: 41, duration: 30 }],
    training_plans: [{ id: 201, title: 'Plan', curriculumId: 41, totalDays: days }],
    training_plan_days: Array.from({ length: days }, (_, i) => ({ id: i + 1, trainingPlanId: 201, dayNumber: i + 1 })),
    training_plan_modules: Array.from({ length: days }, (_, i) => [{ supportActivityId: 7 }, { courseId: 5 }, { moduleId: 601 }, { moduleId: 602 }]
      .map((item, n) => ({ id: i * 10 + n + 1, trainingPlanDayId: i + 1, moduleOrder: n + 1, ...item }))).flat(),
    events
  });
  db = store.db;
}
reset();
useAsSharedClient(() => ({ db }));
const { default: route } = await import('../../src/pages/api/projects/import-agenda.js');
const { planImport } = await import('../../src/lib/projects/agendaImport.js');

const ask = (body = {}) => callRoute(route, 'POST', { body: { projectId: 10, trainingPlanId: 201, ...body }, orgContext: CONTEXT });
/** The tables with something in them: the database here also lists those that were only looked at */
const filled = () => Object.fromEntries(Object.entries(structuredClone(store.tables)).filter(([, rows]) => rows.length > 0));
const time = (date) => new Date(date).toISOString().slice(11, 16);
const agenda = () => store.tables.events.map(({ id, title, start, end }) => [
  `${title} ${new Date(start).getUTCDate()} ${time(start)}-${time(end)}`,
  (store.tables.event_groups ?? []).filter((row) => row.eventsId === id).map((row) => row.groupId),
  (store.tables.event_attendees ?? []).filter((row) => row.eventsId === id).map((row) => row.enrolleeId)
]);
const quietly = async (work) => {
  const { error } = console;
  const lines = [];
  console.error = (...parts) => lines.push(parts);
  try { return [await work(), JSON.stringify(lines)]; } finally { console.error = error; }
};

const WHOLE_DAY = [
  ['Welcome 4 09:00-09:30', [], []],
  ['Course five - Group 1 4 09:30-10:30', [21], [501, 502]],
  ['Course five - Group 2 4 10:30-11:30', [22], [503]],
  ['Course six - Group 1 4 11:30-12:00', [21], [501, 502]], // lunch interrupts it
  ['Course six - Group 1 4 13:00-13:30', [21], [501, 502]],
  ['Course six - Group 2 4 13:30-14:30', [22], [503]],
  ['Lunch Break 4 12:00-13:00', [], []]
];

test('it answers with its result, and every session has its group and the people in it', async () => {
  reset();
  const { statusCode, body } = await ask();
  assert.equal(statusCode, 200, JSON.stringify(body));
  assert.deepEqual(body, {
    success: true, jobId: 'finished', status: 'completed', processed: 4, total: 4, created: 7, timezone: 'UTC', warnings: 0, warningMessages: [], message: 'Import completed. Created 7 events with 0 warnings.'
  });
  assert.deepEqual(agenda(), WHOLE_DAY);
  const [welcome, course] = store.tables.events;
  assert.deepEqual([welcome.eventType, welcome.courseId, course.eventType, course.courseId, course.extendedProps.groupName, course.color], ['other', null, 'course', 5, 'Group 1', '#111111']);
});

test('the database may give the new sessions back in any order', async () => {
  reset();
  const { $transaction } = db;
  db.$transaction = (work) => $transaction((tx) => work(Object.assign(Object.create(tx), {
    events: { ...tx.events, createManyAndReturn: async (args) => (await tx.events.createManyAndReturn(args)).reverse() }
  })));
  await ask();
  assert.deepEqual(agenda(), WHOLE_DAY);
});

test('it ends before the host stops it after 15 seconds, and frees the project when it is frozen halfway', async () => {
  reset();
  const { $transaction } = db;
  let options;
  let perQuestion;
  let idle;
  db.$transaction = (work, ...rest) => {
    [options] = rest;
    return $transaction((tx) => work(Object.assign(Object.create(tx), { $queryRaw: (parts, ...values) => { [perQuestion, idle] = values.map(Number); return tx.$queryRaw(parts, ...values); } })));
  };
  assert.equal((await ask()).statusCode, 200);
  // The wait for a connection, the work, and the question that runs when the time is over
  assert.ok(options.maxWait + options.timeout + perQuestion <= 13000, JSON.stringify({ options, perQuestion }));
  assert.ok(perQuestion >= 2000 && options.timeout >= 8000, 'and a large import has its time');
  assert.ok(idle >= options.timeout && idle <= 12000, `the database ends a frozen import after ${idle} ms`);
});

test('only for the groups that were chosen, and with roles only for the people who have one', async () => {
  reset();
  await ask({ selectedGroups: [22] });
  assert.deepEqual(agenda().flatMap(([, groups]) => groups), [22, 22]);
  reset();
  await ask({ selectedGroups: [22], includeAllParticipants: true });
  assert.deepEqual(agenda().flatMap(([, groups]) => groups), [21, 22, 21, 21, 22]);

  reset();
  const { body } = await ask({ assignByRole: true, selectedRoles: [61] });
  // Course five asks for role 61: one person of group 1, nobody of group 2. Course six asks for none
  assert.deepEqual(body.warningMessages, ['No participants in group "Group 2" match required roles for "Course five" - skipping group']);
  assert.deepEqual(agenda().map(([, , people]) => people).filter((people) => people.length), [[501], [501, 502], [503], [503]]);
  reset();
  await ask({ assignByRole: false, selectedRoles: [61] });
  assert.deepEqual(agenda(), WHOLE_DAY);
});

test('the sessions that are there stay, and the new ones go around them, or on top when that is chosen', async () => {
  const there = { id: 1, title: 'There', projectId: 10, start: at(4, '09:00'), end: at(4, '12:30'), allDay: false };
  reset({ events: [there] });
  await ask({ selectedGroups: [21] });
  assert.deepEqual(agenda().map(([session]) => session), ['There 4 09:00-12:30', 'Welcome 4 13:00-13:30', 'Course five - Group 1 4 13:30-14:30', 'Course six - Group 1 4 14:30-15:30']);
  reset({ events: [there] });
  await ask({ selectedGroups: [21], preserveExistingEvents: false });
  assert.deepEqual(agenda().map(([session]) => session), ['There 4 09:00-12:30', 'Welcome 4 09:00-09:30', 'Course five - Group 1 4 09:30-10:30', 'Course six - Group 1 4 10:30-11:30', 'Lunch Break 4 12:00-13:00']);
});

test('no session is at the time of another one, none is outside the hours or at lunch, and no minute is lost', () => {
  let seed = 11;
  const random = (below) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const after = (date, minutes) => new Date(date.getTime() + minutes * 60000);
  let interrupted = 0;
  for (let round = 0; round < 300; round += 1) {
    const agenda = Array.from({ length: random(12) }, () => { const start = after(at(4 + random(5), '08:00'), 5 * random(100)); return { start, end: after(start, 5 * (1 + random(40))) }; });
    const lengths = Array.from({ length: 6 }, () => 5 * (1 + random(130)));
    const plan = { days: [1, 2, 3].map((dayNumber) => ({ dayNumber, modules: [0, 1].map((n) => { const id = dayNumber * 2 + n; return { course: { id, title: `C${id}`, duration: lengths[id - 2], course_participant_roles: [] } }; }) })) };
    const groups = [21, 22].map((id) => ({ id, groupName: `G${id}`, chipColor: null, people: [] }));
    const { sessions, warnings } = planImport(plan, { settings: { ...HOURS, startDate: at(4, '00:00') }, groups, agenda });
    assert.deepEqual(warnings, []);

    const inOrder = [...sessions, ...agenda.map((one) => ({ ...one, isOld: true }))].sort((one, other) => one.start - other.start);
    let until = 0; // when the last one of the import ends, or one that was there
    for (const { start, end, isOld, lunchOfDay } of inOrder) {
      if (!isOld) {
        assert.ok(start >= until, `${time(start)} on day ${start.getUTCDate()} in round ${round}`);
        const hours = [time(start), time(end)].join('-');
        assert.ok(lunchOfDay ? hours === '12:00-13:00' : (hours >= '09:00' && hours.slice(6) <= '12:00') || (hours >= '13:00' && hours.slice(6) <= '17:00'), hours);
      }
      until = Math.max(until, end);
    }
    for (const [i, length] of lengths.entries()) {
      for (const { id: groupId } of groups) {
        const own = sessions.filter(({ item, group }) => item?.courseId === i + 2 && group.id === groupId);
        assert.equal(own.reduce((sum, { start, end }) => sum + (end - start) / 60000, 0), length);
        assert.ok(own.length === 1 || own.every(({ start, end }) => end - start >= 15 * 60000), `course ${i + 1} in round ${round}`);
        interrupted += own.length > 1 ? 1 : 0;
      }
    }
  }
  assert.ok(interrupted > 1000, String(interrupted));
});

test('a course is as long as all its modules of that day together, and each day has its own part of it', async () => {
  const planned = async (items, days = 1) => {
    reset({ days, groups: [[501]], settings: { lunchTime: null } });
    store.tables.modules = [{ id: 601, title: 'Module one', courseId: 6, duration: 20 }, { id: 602, title: 'Module two', courseId: 6 }, { id: 501, title: 'Module', courseId: 5, duration: 15 }];
    store.tables.training_plan_modules = items.map((item, i) => ({ id: i + 1, trainingPlanDayId: 1, moduleOrder: i + 1, ...item }));
    const { body } = await ask();
    return [agenda().map(([session]) => session), body.warningMessages];
  };
  // As the plan editor saves it: a line for each module, with its length
  assert.deepEqual(await planned([{ courseId: 6, moduleId: 601, customDuration: 30 }, { courseId: 6, moduleId: 602, customDuration: 90 }]), [['Course six - Group 1 4 09:00-11:00'], []]);
  assert.deepEqual((await planned([{ moduleId: 601, customDuration: 30 }, { moduleId: 501, customDuration: 45 }, { moduleId: 602, customDuration: 90 }]))[0], ['Course six - Group 1 4 09:00-11:00', 'Course five - Group 1 4 11:00-11:45']);
  assert.deepEqual((await planned([{ courseId: 6, moduleId: 601, customDuration: 30 }, { courseId: 6, moduleId: 602, customDuration: 90, trainingPlanDayId: 2 }], 2))[0], ['Course six - Group 1 4 09:00-09:30', 'Course six - Group 1 5 09:00-10:30']);
  // Without a length in the plan the module's own counts, and without one the course's
  assert.deepEqual((await planned([{ moduleId: 601 }, { moduleId: 602, customDuration: 40 }]))[0], ['Course six - Group 1 4 09:00-10:00']);
  assert.deepEqual((await planned([{ moduleId: 602 }, { moduleId: 602 }]))[0], ['Course six - Group 1 4 09:00-10:00']);
  // The same module twice on a day counts twice, as in the total the plan shows for that day
  assert.deepEqual((await planned([{ moduleId: 601, customDuration: 30 }, { moduleId: 601, customDuration: 30 }]))[0], ['Course six - Group 1 4 09:00-10:00']);
  assert.deepEqual((await planned([{ courseId: 6, customDuration: 50 }]))[0], ['Course six - Group 1 4 09:00-09:50']);
});

test('a day goes around what the days before left in it, and only a day with sessions gets a lunch break', async () => {
  reset({ days: 2, groups: [[501]], settings: { lunchTime: null } });
  store.tables.training_plan_modules = [{ id: 1, trainingPlanDayId: 1, courseId: 5, customDuration: 600, moduleOrder: 1 }, { id: 2, trainingPlanDayId: 2, courseId: 6, customDuration: 60, moduleOrder: 1 }];
  await ask();
  assert.deepEqual(agenda().map(([session]) => session), ['Course five - Group 1 4 09:00-17:00', 'Course five - Group 1 5 09:00-11:00', 'Course six - Group 1 5 11:00-12:00']);
  reset({ days: 3, groups: [[501]] });
  store.tables.training_plan_modules = [{ id: 1, trainingPlanDayId: 1, courseId: 5, moduleOrder: 1 }, { id: 2, trainingPlanDayId: 3, courseId: 6, moduleOrder: 1 }];
  await ask();
  assert.deepEqual(agenda().map(([session]) => session), ['Course five - Group 1 4 09:00-10:00', 'Lunch Break 4 12:00-13:00', 'Course six - Group 1 6 09:00-10:00', 'Lunch Break 6 12:00-13:00']);
  // When the sessions that are there don't count, neither do the import's own from the day before
  reset({ days: 2, groups: [[501]], settings: { lunchTime: null } });
  store.tables.training_plan_modules = [{ id: 1, trainingPlanDayId: 1, courseId: 5, customDuration: 600, moduleOrder: 1 }, { id: 2, trainingPlanDayId: 2, courseId: 6, customDuration: 60, moduleOrder: 1 }];
  await ask({ preserveExistingEvents: false });
  assert.deepEqual(agenda().map(([session]) => session), ['Course five - Group 1 4 09:00-17:00', 'Course five - Group 1 5 09:00-11:00', 'Course six - Group 1 5 09:00-10:00']);
  // Sent empty, it isn't a no: the import goes around what is there
  reset({ groups: [[501]], settings: { lunchTime: null }, events: [{ id: 1, title: 'There', projectId: 10, start: at(4, '09:00'), end: at(4, '10:00'), allDay: false }] });
  store.tables.training_plan_modules = [{ id: 1, trainingPlanDayId: 1, courseId: 5, moduleOrder: 1 }];
  await ask({ preserveExistingEvents: null });
  assert.equal(agenda().at(-1)[0], 'Course five - Group 1 4 10:00-11:00');
  // A session that began the day before doesn't count as something at lunch time
  reset({ groups: [[501]], events: [{ id: 1, title: 'Long', projectId: 10, start: at(3, '10:00'), end: at(4, '14:00'), allDay: false }] });
  await ask();
  assert.equal(agenda().at(-1)[0], 'Lunch Break 4 12:00-13:00');
});

test('a long plan takes no more questions to the database than a short one', async () => {
  const counted = async (days) => {
    reset({ days });
    const calls = { calls: 0 };
    db = failingAt(store.db, 0, null, calls);
    const { body } = await ask();
    return [body.created, calls.calls];
  };
  const [[few, short], [many, long]] = [await counted(1), await counted(15)];
  assert.ok(few === 7 && many > 80, `${few} and ${many} sessions`);
  assert.equal(long, short);
});

test('all or nothing: whichever question fails, the agenda is as it was and the answer says so', async () => {
  let failed = 0;
  // Once it makes the settings as well, and once it gives them the time zone
  for (const settings of [0, 2]) for (let step = 1; step < 50; step += 1) {
    reset({ settings: { timezone: 'UTC' } });
    store.tables.project_settings.length = settings;
    const before = filled();
    const counted = { calls: 0 };
    db = failingAt(store.db, step, new Error('words of the database'), counted);
    const [answer, log] = await quietly(() => ask({ timezone: 'America/Toronto' }).catch((error) => ({ thrown: error })));
    if (counted.calls < step) break;
    failed += 1;
    assert.deepEqual(filled(), before, `step ${step}`);
    if (answer.thrown) continue; // the check of the project, before the import
    assert.deepEqual([answer.statusCode, answer.body], [500, {
      success: false, status: 'failed', error: 'The import stopped because of an unexpected error, and nothing was saved. Look at the agenda, then import again.'
    }], `step ${step}`);
    assert.doesNotMatch(log, /words of/);
  }
  assert.ok(failed >= 20, `${failed} steps`);
});

test('nothing is written outside that one step', async () => {
  reset();
  store.tables.project_settings = [];
  const outside = [];
  db = new Proxy(store.db, {
    get: (client, table) => (typeof client[table] !== 'object' ? client[table] : new Proxy(client[table], {
      get: (_, method) => (...args) => {
        if (!/^(find|count)/.test(method)) outside.push(`${table}.${method}`);
        return client[table][method](...args);
      }
    }))
  });
  assert.equal((await ask({ timezone: 'America/Toronto' })).body.created, 7);
  assert.deepEqual([outside, store.tables.project_settings.map(({ timezone }) => timezone)], [[], ['America/Toronto']]);
});

test('a second click while the first import runs doesn\'t import twice', async () => {
  reset();
  const answers = await Promise.all([ask(), ask()]);
  assert.deepEqual(answers.map(({ statusCode }) => statusCode).sort(), [200, 409]);
  assert.equal(answers.find(({ statusCode }) => statusCode === 409).body.error, 'An import into this project is already running. Wait a moment, then look at the agenda.');
  assert.deepEqual(agenda(), WHOLE_DAY);
  // Into two projects at the same time is fine, and so is a next one into the same
  reset();
  const both = await Promise.all([ask(), ask({ projectId: 11 })]);
  assert.deepEqual(both.map(({ statusCode }) => statusCode), [200, 200]);
  assert.equal((await ask()).statusCode, 200);
});

test('what can\'t be imported is refused, and nothing is written', async () => {
  for (const [body, status, message] of [
    [{ projectId: undefined }, 400, 'The project\'s number is missing'],
    [{ trainingPlanId: '' }, 400, 'The training plan\'s number is missing'],
    [{ trainingPlanId: 999 }, 404, 'Training plan not found'],
    [{ trainingPlanId: 'a plan' }, 400, 'The training plan\'s number isn\'t a number'],
    [{ selectedGroups: ['Red'] }, 400, 'The list of groups can\'t be read: a group\'s number isn\'t a number'],
    [{ selectedRoles: 'Lead' }, 400, 'The list of roles can\'t be read'],
    [{ timezone: 'Somewhere' }, 400, 'The time zone can\'t be read'],
    [{ selectedGroups: [29] }, 400, 'The import needs at least one group of this project']
  ]) {
    reset();
    const before = filled();
    const res = await ask(body);
    assert.deepEqual([res.statusCode, res.body.error], [status, message], JSON.stringify(body));
    assert.deepEqual(filled(), before);
  }
  reset({ groups: [] });
  store.tables.project_settings = [];
  assert.equal((await ask({ includeAllParticipants: true })).body.error, 'The import needs at least one group of this project');
  assert.deepEqual(store.tables.project_settings, []);
});

test('a plan item that an older link takes to another organization is left out, and so is its person in a group', async () => {
  reset();
  const expected = (await ask()).body;
  reset();
  store.tables.courses.push({ id: 95, title: 'Theirs', sub_organizationId: 9, duration: 60 });
  store.tables.modules.push({ id: 960, title: 'Theirs', courseId: 95 });
  store.tables.curriculums.push({ id: 49, title: 'Theirs', sub_organizationId: 9 });
  store.tables.supportActivities.push({ id: 97, title: 'Theirs', curriculumId: 49, duration: 30 });
  store.tables.training_plan_modules.push(...[{ courseId: 95 }, { moduleId: 960 }, { supportActivityId: 97 }].map((item, n) => ({ id: 900 + n, trainingPlanDayId: 1, moduleOrder: 9 + n, ...item })));
  store.tables.projects.push({ id: 90, title: 'Theirs', sub_organizationId: 9 });
  store.tables.participants.push({ id: 'p590', firstName: 'B', lastName: 'Person', email: 'b@example.test', sub_organization: 9, roleId: null });
  store.tables.project_participants.push({ id: 590, projectId: 90, participantId: 'p590', status: 'active' });
  store.tables.group_participants.push({ id: 590, groupId: 21, participantId: 590 });
  const { statusCode, body } = await ask();
  assert.equal(statusCode, 200);
  assert.deepEqual(body, expected);
  assert.deepEqual(agenda(), WHOLE_DAY);
});

test('a window from before: it closes after its own import, and stops waiting for any other', async () => {
  const progress = async (jobId) => (await callRoute(route, 'GET', { query: { jobId }, orgContext: CONTEXT })).body;
  reset();
  const { body } = await ask();
  assert.equal(body.success && (await progress(body.jobId)).status, 'completed');
  const older = await progress('0b0e7f2c-6c1c-4a52-9d6f-1f1d4bb7f0aa');
  assert.deepEqual([older.status, older.error], ['failed', "The progress of this import can't be shown any more. Look at the agenda before you import again."]);
  assert.equal((await callRoute(route, 'GET', { orgContext: CONTEXT })).statusCode, 400);
});

test('the import window lists the plans that can be imported, and no other', async () => {
  reset({ days: 2 });
  const { default: settings } = await import('../../src/pages/api/projects/fetchProjectSettings.js');
  store.tables.training_plans[0].totalDays = 5; // what was planned once; the plan has two days
  store.tables.sub_organizations = [{ id: 1, title: 'Own', organizationId: 'org-a' }, { id: 9, title: 'Other', organizationId: 'org-b' }];
  store.tables.projects.push({ id: 90, title: 'Of another organization', sub_organizationId: 9 });
  store.tables.curriculums.push({ id: 42, title: 'Not in the project', sub_organizationId: 1 }, { id: 49, title: 'Of another organization', sub_organizationId: 9 });
  store.tables.project_curriculums.push({ id: 3, projectId: 10, curriculumId: 49 });
  const plan = (id, curriculumId, projectId = null) => ({ id, title: `Plan ${id}`, curriculumId, projectId, totalDays: 1 });
  store.tables.training_plans.push(plan(202, 41, 10), plan(203, 42, 10), plan(204, 42), plan(205, 41, 11), plan(206, 49), plan(207, 49, 10), plan(208, 41, 90));

  const { statusCode, body } = await callRoute(settings, 'POST', { body: { projectId: 10 }, orgContext: CONTEXT });
  assert.equal(statusCode, 200, JSON.stringify(body));
  const { trainingPlans, summary } = body.data;
  assert.deepEqual(trainingPlans.map(({ id }) => id).sort(), [201, 202, 203], 'of its curriculum, its own, and both ways once');
  assert.equal(summary.trainingPlanCount, 3);
  const listed = trainingPlans.find(({ id }) => id === 201);
  assert.deepEqual([listed.curriculumTitle, listed.totalItems, listed.actualDays], ['Curriculum', 8, 2]);
  assert.ok(!('days' in listed), 'numbers only, not the days themselves');

  for (const { id } of store.tables.training_plans) {
    const { statusCode: answer } = await ask({ trainingPlanId: id });
    assert.equal(answer, trainingPlans.some((one) => one.id === id) ? 200 : 404, `plan ${id}`);
  }
});
