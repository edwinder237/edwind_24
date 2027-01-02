// Run with: node --test tests/unit/projectFields.test.mjs
// The routes that make a project, change it and delete it say what they accept. Here: what the screens really send is
// saved, a refusal says what is wrong and saves nothing, and a new project is made with all that belongs to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';

process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder'; // read when the subscription service loads; nothing is sent
register('../helpers/routeLoader.mjs', import.meta.url);

const orgContext = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: true, permissions: [] };
const DAY = new Date('2027-01-04');
const USUAL = { startOfDayTime: '09:00', endOfDayTime: '17:00', lunchTime: '12:00-13:00', timezone: 'America/Toronto', workingDays: ['monday', 'friday'] };

let store;
useAsSharedClient(() => store);
const { invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');
test.beforeEach((t) => {
  invalidateSubscriptionCache('org-a');
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  t.mock.method(console, 'error', () => {});
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'Own' }],
    sub_organizations: [{ id: 1, title: 'Team', organizationId: 'org-a' }, { id: 2, title: 'Other team', organizationId: 'org-a' }],
    user: [{ id: 'u-1', workos_user_id: 'user_a', name: 'Ann', email: 'ann@example.test', sub_organizationId: 1 }, { id: 'u-2', name: 'Ben', email: 'ben@example.test', sub_organizationId: 1 }, { id: 'u-9', name: 'Elsewhere', sub_organizationId: 9 }],
    projects: [
      { id: 10, cuid: 'ten', title: 'Project', summary: 'About it', sub_organizationId: 1, CreatedBy: 'u-1', trainingRecipientId: 7, projectStatus: 'planning', projectType: 'Onboarding', tags: '["a"]', language: 'French', location: '{"place":1}', published: true, backgroundImg: 'a.png', color: '#111', startDate: DAY, endDate: DAY },
      { id: 90, cuid: 'ninety', title: 'Of another', sub_organizationId: 9, CreatedBy: 'u-9', projectStatus: 'planning' }
    ],
    project_settings: [{ id: 1, projectId: 10, createdBy: 'u-1', startDate: DAY, endDate: DAY, ...USUAL }],
    training_recipients: [{ id: 7, name: 'Client', sub_organizationId: 1 }, { id: 8, name: 'Other client', sub_organizationId: 1 }, { id: 79, name: 'Foreign', sub_organizationId: 9 }],
    instructors: [{ id: 5, firstName: 'I', lastName: 'One', email: 'i@example.test', sub_organizationId: 1 }, { id: 59, firstName: 'Foreign', lastName: 'One', sub_organizationId: 9 }],
    courses: [{ id: 30, title: 'Own course', sub_organizationId: 1 }, { id: 31, title: 'Second course', sub_organizationId: 2 }, { id: 39, title: 'Foreign course', sub_organizationId: 9 }],
    curriculums: [{ id: 40, title: 'Model', description: 'Of all', isDefault: true, sub_organizationId: 1 }, { id: 41, title: 'Ordinary', sub_organizationId: 1 }, { id: 49, title: 'Foreign', sub_organizationId: 9 }],
    curriculum_courses: [30, 31, 39].map((courseId, index) => ({ id: index + 1, curriculumId: 40, courseId })),
    supportActivities: [{ id: 1, title: 'Welcome', curriculumId: 40, createdBy: 'u-1' }],
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 40 }],
    groups: [{ id: 21, groupName: 'Red', projectId: 10 }, { id: 22, groupName: 'Blue', projectId: 10 }, { id: 29, groupName: 'Foreign', projectId: 90 }],
    group_curriculums: [{ id: 1, groupId: 21, curriculumId: 40 }, { id: 2, groupId: 29, curriculumId: 40 }],
    participants: [{ id: 'p-1', firstName: 'P', lastName: 'One', email: 'p1@example.test', sub_organization: 1 }],
    project_participants: [{ id: 501, projectId: 10, participantId: 'p-1', status: 'active', trainingRecipientId: 7 }],
    events: [{ id: 1, title: 'With the zone', projectId: 10, timezone: 'America/Toronto' }, { id: 2, title: 'In another', projectId: 10, timezone: 'Asia/Tokyo' }, { id: 3, title: 'Foreign', projectId: 90, timezone: 'America/Toronto' }],
    subscriptions: [], usage_logs: [], sub_organization_participant_role: [] // only looked at
  });
});

const NAMES = {
  make: 'db-create-project', change: 'updateProject', status: 'update-status', settings: 'update-project-settings', reassign: 'reassign',
  erase: 'db-delete-project', addCurriculum: 'add-curriculum', removeCurriculum: 'remove-curriculum', readSettings: 'fetchProjectSettings'
};
const METHODS = { change: 'PUT', status: 'PUT', settings: 'PUT', removeCurriculum: 'DELETE' };
const routes = Object.fromEntries(await Promise.all(Object.entries(NAMES).map(async ([name, file]) => [name, (await import(`../../src/pages/api/projects/${file}.js`)).default])));
/** As a browser sends it */
const send = (name, body, context = orgContext) => callRoute(routes[name], METHODS[name] ?? 'POST', { orgContext: structuredClone(context), body: JSON.parse(JSON.stringify(body)) });
const done = async (...asked) => {
  const { statusCode, body } = await send(...asked);
  assert.ok([200, 201].includes(statusCode), `${asked[0]}: ${JSON.stringify(body)}`);
  return body;
};
const refused = async (...asked) => {
  const before = structuredClone(store.tables);
  const { statusCode, body } = await send(...asked);
  assert.deepEqual(store.tables, before, 'nothing is saved');
  return [statusCode, body.error];
};
const project = (id = 10) => store.tables.projects.find((one) => one.id === id);
const settingsOf = (projectId) => store.tables.project_settings.find((one) => one.projectId === projectId);
const pick = (record, names) => Object.fromEntries(names.map((name) => [name, record[name] ?? null]));

// ---------- a new project ----------

// As the form sends it. What isn't a field of a project is sent along
const typed = {
  sortorder: 1, cuid: 'k3yk3y', sub_organizationId: 2, createdBy: 'u-2', createdAt: '2026-12-31T10:00:00.000Z', published: false, title: ' Client | Onboarding ', summary: 'Description',
  duration: 180, tags: '["Sales"]', projectType: 'Onboarding', deliveryMethod: 'In Person', projectCategory: 'automotive', projectStatus: 'started', startDate: '2027-01-04', endDate: '2027-01-08',
  color: '', language: 'English', location: 'location', trainingRecipientId: 7, instructorId: 5, curriculumId: 41, isDefaultCurriculum: false, timezone: 'America/Toronto'
};
const make = (more) => ({ newProject: { ...typed, ...more } });

test('a new project: what the form sends is saved, and the creator is who is signed in', async () => {
  const { projectId } = await done('make', make());
  assert.deepEqual(pick(project(projectId), ['cuid', 'title', 'summary', 'duration', 'tags', 'projectType', 'projectCategory', 'projectStatus', 'color', 'language', 'location', 'published', 'trainingRecipientId', 'sub_organizationId', 'CreatedBy', 'updatedby', 'startDate']), {
    cuid: 'k3yk3y', title: 'Client | Onboarding', summary: 'Description', duration: 180, tags: '["Sales"]', projectType: 'Onboarding', projectCategory: 'automotive', projectStatus: 'planning', color: '#3498db',
    language: 'English', location: 'location', published: false, trainingRecipientId: 7, sub_organizationId: 2, CreatedBy: 'u-1', updatedby: 'u-1', startDate: null
  });
  assert.deepEqual(pick(settingsOf(projectId), ['startDate', 'endDate', 'timezone', 'startOfDayTime', 'endOfDayTime', 'lunchTime', 'createdBy']), {
    startDate: DAY, endDate: new Date('2027-01-08'), timezone: 'America/Toronto', startOfDayTime: '09:00', endOfDayTime: '17:00', lunchTime: '12:00-13:00', createdBy: 'u-1'
  });
  assert.deepEqual(store.tables.project_curriculums.filter((one) => one.projectId === projectId).map((one) => one.curriculumId), [41]);
  assert.deepEqual(store.tables.project_instructors.map((one) => [one.projectId, one.instructorId, one.instructorType]), [[projectId, 5, 'main']]);
  assert.equal(store.tables.curriculums.length, 3, 'an ordinary curriculum is linked, not copied');
});

test('a new project with a default curriculum gets a copy of its own, with the organization\'s own courses', async () => {
  const { projectId } = await done('make', make({ curriculumId: 40, isDefaultCurriculum: true }));
  const [{ curriculumId }] = store.tables.project_curriculums.filter((one) => one.projectId === projectId);
  const copy = store.tables.curriculums.find((one) => one.id === curriculumId);
  assert.deepEqual(pick(copy, ['title', 'description', 'isDefault', 'sub_organizationId']), { title: 'Client | Onboarding - Curriculum', description: 'Of all', isDefault: false, sub_organizationId: 2 });
  assert.notEqual(curriculumId, 40);
  assert.deepEqual(store.tables.curriculum_courses.filter((one) => one.curriculumId === curriculumId).map((one) => one.courseId), [30, 31]);
  assert.deepEqual(store.tables.supportActivities.filter((one) => one.curriculumId === curriculumId).map((one) => one.title), ['Welcome']);
});

test('a new project is made in one go, with all that belongs to it', async () => {
  store.writes.length = 0;
  await done('make', make({ curriculumId: 40, isDefaultCurriculum: true }));
  assert.deepEqual(store.writes.map((one) => `${one.model} ${one.op}`), ['projects create']);
});

test('a new project with only what it needs', async () => {
  const { projectId } = await done('make', { newProject: { cuid: 'k', title: 'Bare', language: '', tags: null, location: '', published: null, trainingRecipientId: null, curriculumId: '', instructorId: null, timezone: '' } });
  assert.deepEqual(pick(project(projectId), ['title', 'summary', 'duration', 'projectCategory', 'projectStatus', 'backgroundImg', 'language', 'published', 'sub_organizationId', 'tags', 'location']), {
    title: 'Bare', summary: null, duration: 30, projectCategory: 'CategoryB', projectStatus: 'planning', backgroundImg: 'image_url.jpg', language: 'English', published: false, sub_organizationId: 1, tags: null, location: null
  });
  assert.deepEqual([settingsOf(projectId), store.tables.project_instructors ?? []], [undefined, []]);
  // A time zone alone is kept too
  const second = await done('make', { newProject: { cuid: 'k2', title: 'With a zone', timezone: 'Europe/Paris' } });
  assert.deepEqual(pick(settingsOf(second.projectId), ['timezone', 'startDate', 'startOfDayTime']), { timezone: 'Europe/Paris', startDate: null, startOfDayTime: '09:00' });
});

test('a new project: what is refused, and with which words', async () => {
  for (const [more, answer] of [
    [{ title: ' ', cuid: undefined }, [400, 'The project\'s key is missing. The title is missing']],
    [{ title: 'x'.repeat(256) }, [400, 'The title is longer than 255 characters']],
    [{ summary: 'x'.repeat(1001) }, [400, 'The description is longer than 1000 characters']],
    [{ startDate: '2027-02-30', endDate: 'soon' }, [400, 'The start date can\'t be read. The end date can\'t be read']],
    [{ timezone: 'Nowhere/Town' }, [400, 'The time zone can\'t be read']],
    [{ trainingRecipientId: 'x' }, [400, 'The training recipient\'s number isn\'t a number']],
    [{ trainingRecipientId: 79 }, [400, 'Training recipient not found']],
    [{ curriculumId: 49 }, [400, 'Curriculum not found']],
    [{ instructorId: 59 }, [400, 'Instructor not found']],
    [{ sub_organizationId: 9 }, [403, 'Sub-organization does not belong to your organization']]
  ]) assert.deepEqual(await refused('make', make(more)), answer, JSON.stringify(more).slice(0, 80));
  assert.deepEqual(await refused('make', {}), [400, 'The project is missing']);
  assert.deepEqual(await refused('make', { newProject: 'New' }), [400, 'The project can\'t be read']);
});

// ---------- its status ----------

test('a status that the app doesn\'t have is planning, everywhere the same', async () => {
  const { ACTIVE_PROJECT_STATUS, CLOSED_PROJECT_STATUS, PROJECT_STATUS, projectStatusOf } = await import('../../src/constants/index.js');
  assert.deepEqual([ACTIVE_PROJECT_STATUS, CLOSED_PROJECT_STATUS], [['planning', 'scheduled', 'in_progress'], ['completed', 'on_hold', 'cancelled', 'archived', 'deleted']]);
  for (const status of [...Object.values(PROJECT_STATUS), 'deleted']) assert.equal(projectStatusOf(status), status);
  for (const older of ['started', 'In Progress', 'ongoing', 'Planning', '', null, undefined]) assert.equal(projectStatusOf(older), 'planning', String(older));

  project().projectStatus = 'started';
  const { project: changed } = await done('change', { id: 10, title: 'Renamed' });
  assert.deepEqual([changed.projectStatus, project().projectStatus], ['planning', 'started'], 'what is saved stays until somebody sets one');
  const ask = async (path, method, asked) => (await callRoute((await import(`../../src/pages/api/${path}.js`)).default, method, { orgContext: structuredClone(orgContext), ...asked })).body;
  const { projects } = await ask('projects/fetchProjects', 'GET', {});
  const client = await ask('training-recipients/fetchSingle', 'GET', { query: { id: '7' } });
  const { data: { project: settings } } = await ask('projects/fetchProjectSettings', 'POST', { body: { projectId: 10 } });
  const person = await ask('participants/fetchSingle', 'GET', { query: { participantId: 'p-1' } });
  assert.deepEqual([projects.map((one) => one.projectStatus), client.projects.map((one) => one.status), client.participants[0].projects.map((one) => one.status), person.projects.map((one) => one.status), [settings.projectStatus, settings.status]], [['planning'], ['planning'], ['planning'], ['planning'], ['planning', 'planning']]);
});

test('the page of a client counts the projects that are going on', async () => {
  const { default: page } = await import('../../src/pages/api/training-recipients/fetchSingle.js');
  const counted = [];
  for (const status of ['planning', 'scheduled', 'in_progress', 'started', 'completed', 'on_hold', 'cancelled', 'archived']) {
    project().projectStatus = status;
    const { body } = await callRoute(page, 'GET', { orgContext: structuredClone(orgContext), query: { id: '7' } });
    counted.push([status, body.recipient.stats.totalProjects, body.recipient.stats.activeProjects]);
  }
  assert.deepEqual(counted.filter(([, , active]) => active === 1).map(([status]) => status), ['planning', 'scheduled', 'in_progress', 'started']);
  assert.ok(counted.every(([, total]) => total === 1));
});

// ---------- changing it ----------

test('each screen sends its own field, and the others stay', async () => {
  const before = structuredClone(project());
  for (const [sent, changes] of [
    [{ projectStatus: 'archived' }, { projectStatus: 'archived' }],
    [{ title: ' Renamed ' }, { title: 'Renamed' }],
    [{ description: 'Else' }, { summary: 'Else' }],
    [{ description: '' }, { summary: null }],
    [{ tags: '["a","b"]' }, { tags: '["a","b"]' }],
    [{ tags: '[]' }, { tags: '[]' }],
    [{ tags: '' }, { tags: '[]' }],
    [{ trainingRecipientId: 8 }, { trainingRecipientId: 8 }],
    [{ type: 'Other', sharing: false, color: '', backgroundImg: null, location: '', language: 'English' }, { projectType: 'Other', published: false, color: null, backgroundImg: null, location: '', language: 'English' }],
    [{ startDate: '2027-02-01', endDate: null }, { startDate: new Date('2027-02-01'), endDate: null }]
  ]) {
    store.tables.projects[0] = structuredClone(before);
    await done('change', { id: 10, ...sent });
    assert.deepEqual(project(), { ...before, ...changes }, JSON.stringify(sent));
  }
});

test('the answer is the project as the list has it, without the people, the groups and the sessions', async () => {
  const { success, message, project: answer } = await done('change', { id: 10, title: 'Renamed' });
  assert.deepEqual([success, message, answer.id, answer.title, answer.user, answer.training_recipient], [true, 'Project updated successfully', 10, 'Renamed', { id: 'u-1', name: 'Ann' }, { name: 'Client', img: null }]);
  for (const field of ['participants', 'groups', 'events', 'project_curriculums', 'location']) assert.equal(field in answer, false, field);
});

test('a client of another organization isn\'t shown, so it comes back empty: no change', async () => {
  project().trainingRecipientId = 79;
  await done('change', { id: 10, trainingRecipientId: null });
  assert.equal(project().trainingRecipientId, 79);
  project().trainingRecipientId = 7;
  await done('change', { id: 10, trainingRecipientId: null });
  assert.deepEqual([project().trainingRecipientId, store.tables.project_participants[0].trainingRecipientId], [null, 7]);
  await done('change', { id: 10, trainingRecipientId: 8 });
  assert.equal(store.tables.project_participants[0].trainingRecipientId, 8, 'a new one is for the people too');
});

test('changing a project: what is refused, and with which words', async () => {
  for (const title of ['  ', '', null]) assert.deepEqual(await refused('change', { id: 10, title, language: '', sharing: null, projectStatus: '' }), [400, 'The title is missing. The language is missing. Shared is missing. The status is missing']);
  for (const [sent, answer] of [
    [{ id: undefined, title: 'x' }, [400, 'The project\'s number is missing']],
    [{ id: 90, title: 'x' }, [404, 'Project not found']],
    [{ title: 'x'.repeat(256), description: 'x'.repeat(1001) }, [400, 'The title is longer than 255 characters. The description is longer than 1000 characters']],
    [{ projectStatus: 'deleted' }, [400, 'The status isn\'t one of: planning, scheduled, in_progress, completed, on_hold, cancelled, archived']],
    [{ trainingRecipientId: 79 }, [404, 'Training recipient not found']],
    [{ curriculumId: 49 }, [404, 'Curriculum not found']],
    [{ startDate: 'soon' }, [400, 'The start date can\'t be read']]
  ]) assert.deepEqual(await refused('change', { id: 10, ...sent }), answer, JSON.stringify(sent).slice(0, 80));
});

test('the status on the page of the project', async () => {
  const { project: answer } = await done('status', { projectId: 10, status: 'completed' });
  assert.deepEqual([answer.id, answer.projectStatus, project().projectStatus], [10, 'completed', 'completed']);
  assert.ok(answer.lastUpdated > new Date(Date.now() - 60_000));
  assert.deepEqual(await refused('status', { projectId: 10, status: 'started' }), [400, 'The status isn\'t one of: planning, scheduled, in_progress, completed, on_hold, cancelled, archived']);
  assert.deepEqual(await refused('status', { status: '' }), [400, 'The project\'s number is missing. The status is missing']);
  assert.deepEqual(await refused('status', { projectId: 90, status: 'completed' }), [404, 'Project not found']);
});

// ---------- its settings ----------

test('the settings as the tab sends them, all at once', async () => {
  const sent = { startDate: '2027-02-01', endDate: '2027-02-05T00:00:00.000Z', startOfDayTime: '08:00', endOfDayTime: '16:00', lunchTime: '11:00-12:00', timezone: 'Europe/Paris', workingDays: ['saturday', 'sunday'] };
  const { settings, affectedEvents, project: about } = await done('settings', { projectId: 10, ...sent });
  assert.deepEqual(pick(settingsOf(10), Object.keys(sent)), { ...sent, startDate: new Date('2027-02-01'), endDate: new Date('2027-02-05') });
  assert.deepEqual([settings.timezone, affectedEvents, about], ['Europe/Paris', 1, { id: 10, title: 'Project' }]);
  assert.deepEqual(store.tables.events.map((one) => one.timezone), ['Europe/Paris', 'Asia/Tokyo', 'America/Toronto'], 'a session with another zone keeps it');
});

test('one setting alone leaves the others, and null empties a date or the lunch', async () => {
  const before = structuredClone(settingsOf(10));
  await done('settings', { projectId: '10', timezone: 'America/Toronto' });
  await done('settings', { projectId: 10, startDate: null, lunchTime: null });
  const { updatedAt, updatedBy, ...now } = settingsOf(10);
  const { updatedAt: earlier, ...then } = before;
  assert.deepEqual([now, updatedBy], [{ ...then, startDate: null, lunchTime: null }, 'user_a']);
  assert.equal(store.tables.events[0].timezone, 'America/Toronto');
});

test('the first settings of a project: what is sent, and the usual for the rest', async () => {
  store.tables.project_settings.length = 0;
  const { affectedEvents } = await done('settings', { projectId: 10, endOfDayTime: '16:00', lunchTime: null, timezone: 'Europe/Paris' });
  assert.deepEqual(pick(settingsOf(10), ['startOfDayTime', 'endOfDayTime', 'lunchTime', 'timezone', 'createdBy', 'startDate']), { startOfDayTime: '09:00', endOfDayTime: '16:00', lunchTime: null, timezone: 'Europe/Paris', createdBy: 'user_a', startDate: null });
  assert.equal(affectedEvents, 0);
});

test('the settings: what is refused, and a time zone that was saved before there was a check stays', async () => {
  settingsOf(10).endOfDayTime = '16:00';
  for (const [sent, answer] of [
    [{ timezone: 'Nowhere/Town' }, [400, 'The time zone can\'t be read']],
    [{ timezone: '', startOfDayTime: null }, [400, 'The start of the day is missing. The time zone is missing']],
    [{ startDate: '2027-13-01' }, [400, 'The start date can\'t be read']],
    [{ endOfDayTime: '08:00' }, [400, 'The project\'s working day must end after it starts']],
    [{ startOfDayTime: '16:30' }, [400, 'The project\'s working day must end after it starts']],
    [{ workingDays: ['monday', 'someday'] }, [400, 'The working days can\'t be read: a day isn\'t one of: sunday, monday, tuesday, wednesday, thursday, friday, saturday']],
    [{ projectId: 90 }, [404, 'Project not found']],
    [{ projectId: '' }, [400, 'The project\'s number is missing']]
  ]) assert.deepEqual(await refused('settings', { projectId: 10, ...sent }), answer, JSON.stringify(sent));
  settingsOf(10).timezone = 'Eastern';
  await done('settings', { projectId: 10, ...USUAL, timezone: 'Eastern', startOfDayTime: '10:00' });
  assert.equal(settingsOf(10).startOfDayTime, '10:00');
});

/** What each transaction did, without the questions with which req.db looks at every link before it is written */
const written = (steps) => steps.map((one) => one.map(([what]) => what).filter((what) => !what.endsWith('.count')));

test('a time zone goes to the settings and to the sessions, or to neither', async () => {
  const steps = stepsOfTransactions(store.db);
  await done('settings', { projectId: 10, timezone: 'Europe/Paris' });
  assert.deepEqual(written(steps), [['project_settings.upsert', 'events.updateMany']]);
  const before = structuredClone([store.tables.project_settings, store.tables.events]);
  store.db.events.updateMany = async () => { throw new Error('the database stopped'); };
  await assert.rejects(send('settings', { projectId: 10, timezone: 'Asia/Tokyo' }), /the database stopped/);
  assert.deepEqual([store.tables.project_settings, store.tables.events], before);
});

// ---------- its owner, its end ----------

test('another owner', async () => {
  const { success, message } = await done('reassign', { projectId: 10, newUserId: 'u-2' });
  assert.deepEqual([success, message, project().CreatedBy], [true, 'Project reassigned to Ben', 'u-2']);
  for (const [sent, answer] of [
    [{ newUserId: 'u-2' }, [400, 'User is already the owner of this project']],
    [{ newUserId: 'u-9' }, [404, 'User not found in your organization']],
    [{ newUserId: { not: '' } }, [400, 'The new owner can\'t be read']],
    [{ projectId: undefined, newUserId: '' }, [400, 'The project\'s number is missing. The new owner is missing']],
    [{ projectId: 90, newUserId: 'u-1' }, [404, 'Project not found']]
  ]) assert.deepEqual(await refused('reassign', { projectId: 10, ...sent }), answer, JSON.stringify(sent));
});

test('deleting a project: it and its sessions are put away, by an admin only', async () => {
  for (const [sent, answer] of [[{}, [400, 'The project\'s number is missing']], [{ projectCUID: 'ten' }, [400, 'The project\'s number isn\'t a number']], [{ projectCUID: 90 }, [404, 'Project not found']]]) {
    assert.deepEqual(await refused('erase', sent), answer, JSON.stringify(sent));
  }
  assert.deepEqual(await refused('erase', { projectCUID: 10 }, { ...orgContext, isAdmin: false }), [403, 'Only administrators can permanently delete projects']);
  await done('erase', { projectCUID: 10 });
  assert.deepEqual([project().projectStatus, project().deletedBy, project().deletedAt instanceof Date], ['deleted', 'user_a', true]);
  assert.deepEqual(store.tables.events.map((one) => one.deletedAt instanceof Date), [true, true, false]);
});

// ---------- its curriculums ----------

test('a curriculum goes to the project and to all of its groups, and comes back with its own courses', async () => {
  await done('removeCurriculum', { projectId: 10, curriculumId: 40 });
  assert.deepEqual([store.tables.project_curriculums, store.tables.group_curriculums.map((one) => one.groupId)], [[], [29]], 'not from the groups of another project');
  const { data } = await done('addCurriculum', { projectId: 10, curriculumId: '40' });
  assert.deepEqual([data.projectId, data.curriculumId, data.curriculum.title, data.curriculum.curriculum_courses.length], [10, 40, 'Model', 2]);
  assert.deepEqual(store.tables.group_curriculums.filter((one) => one.groupId !== 29).map((one) => [one.groupId, one.curriculumId, one.isActive, one.assignedBy]), [[21, 40, true, 'system'], [22, 40, true, 'system']]);
  // The settings count the same courses
  const { data: { projectCurriculums } } = await done('readSettings', { projectId: 10 });
  assert.deepEqual(projectCurriculums.map(({ curriculum }) => [curriculum.title, curriculum.curriculum_courses.length]), [['Model', 2]]);
});

test('a curriculum: what is refused, and with which words', async () => {
  for (const [name, sent, answer] of [
    ['addCurriculum', { curriculumId: 40 }, [400, 'Curriculum is already added to this project']],
    ['addCurriculum', { curriculumId: 49 }, [404, 'Curriculum not found']],
    ['addCurriculum', { projectId: 90, curriculumId: 41 }, [404, 'Project not found']],
    ['addCurriculum', { projectId: 'x' }, [400, 'The project\'s number isn\'t a number. The curriculum\'s number is missing']],
    ['removeCurriculum', { curriculumId: 41 }, [404, 'Curriculum is not associated with this project']],
    ['removeCurriculum', { projectId: 90, curriculumId: 40 }, [404, 'Project not found']],
    ['removeCurriculum', { projectId: null, curriculumId: 'x' }, [400, 'The project\'s number is missing. The curriculum\'s number isn\'t a number']]
  ]) assert.deepEqual(await refused(name, { projectId: 10, ...sent }), answer, `${name} ${JSON.stringify(sent)}`);
});

test('a curriculum is in all of its places, or in none', async () => {
  const steps = stepsOfTransactions(store.db);
  await done('addCurriculum', { projectId: 10, curriculumId: 41 });
  await done('removeCurriculum', { projectId: 10, curriculumId: 41 });
  assert.deepEqual(written(steps), [['project_curriculums.create', 'groups.findMany', 'group_curriculums.createMany'], ['project_curriculums.deleteMany', 'group_curriculums.deleteMany']]);
  const before = structuredClone([store.tables.project_curriculums, store.tables.group_curriculums]);
  for (const [name, curriculumId] of [['addCurriculum', 41], ['removeCurriculum', 40]]) {
    for (const op of ['createMany', 'deleteMany']) store.db.group_curriculums[op] = async () => { throw new Error('the database stopped'); };
    await assert.rejects(send(name, { projectId: 10, curriculumId }), /the database stopped/);
    assert.deepEqual([store.tables.project_curriculums, store.tables.group_curriculums], before, name);
  }
});
