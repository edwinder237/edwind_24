// Run with: node --test tests/unit/savesOnlyWhatIsSent.test.mjs
// A screen saves a part of a record: everything else of it stays. Each case starts with a record that has a value
// in every field the schema knows, saves with exactly what the screen sends, and compares all fields.
// A new route that updates a record gets a case here, or a line in FIXED_FIELDS (see the last test).
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { Prisma } from '@prisma/client';
import { createSchemaDb, fillRow, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { callRoute } from '../helpers/stubDb.mjs';
import { OWN_CONTEXT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
for (const name of ['WORKOS_API_KEY', 'STRIPE_SECRET_KEY']) process.env[name] = 'made_up';
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
let store;
useAsSharedClient(() => store);

const NOW = new Date('2027-01-05T12:00:00.000Z');
const API = new URL('../../src/pages/api/', import.meta.url);
const ME = OWN_CONTEXT.userId;
// Who saved it last and when: every save changes that
const WHO_AND_WHEN = new Set(['updatedAt', 'updatedBy', 'updatedby', 'lastUpdated']);

/** Every case: [what the person does, route, { table, id, method, query, body, before }, what is another value afterwards] */
const CASES = [
  ['the author on a course page', 'courses/updateCourse', { table: 'courses', id: 1701, body: { id: 1701, title: 'Own course', authorName: 'Somebody new' } }, { authorName: 'Somebody new' }],

  ['tick an item of a course in a project', 'projects/checklist-progress', { method: 'POST', table: 'project_course_checklist_progress', id: 1821, before: { completed: false, completedAt: null, completedBy: null }, body: { projectId: 1301, checklistItemId: 1751, completed: true, itemType: 'course' } }, { completed: true, completedAt: NOW, completedBy: ME }],
  ['untick it', 'projects/checklist-progress', { method: 'POST', table: 'project_course_checklist_progress', id: 1821, before: { completed: true }, body: { projectId: 1301, checklistItemId: 1751, completed: false, itemType: 'course' } }, { completed: false, completedAt: null, completedBy: null }],
  ['the note of a ticked item', 'projects/checklist-progress', { method: 'POST', table: 'project_course_checklist_progress', id: 1821, before: { completed: true }, body: { projectId: 1301, checklistItemId: 1751, completed: true, notes: 'Another note', itemType: 'course' } }, { notes: 'Another note' }],
  ['the note of a ticked item, emptied', 'projects/checklist-progress', { method: 'POST', table: 'project_course_checklist_progress', id: 1821, before: { completed: true }, body: { projectId: 1301, checklistItemId: 1751, completed: true, notes: null, itemType: 'course' } }, { notes: null }],
  ['tick an item of a curriculum in a project', 'projects/checklist-progress', { method: 'POST', table: 'project_curriculum_checklist_progress', id: 1824, before: { completed: false, completedAt: null, completedBy: null }, body: { projectId: 1301, checklistItemId: 1812, completed: true, itemType: 'curriculum' } }, { completed: true, completedAt: NOW, completedBy: ME }],
  ['the note of a ticked item of a curriculum', 'projects/checklist-progress', { method: 'POST', table: 'project_curriculum_checklist_progress', id: 1824, before: { completed: true }, body: { projectId: 1301, checklistItemId: 1812, completed: true, notes: 'Another note', itemType: 'curriculum' } }, { notes: 'Another note' }],
  ['the same by the number of the mark: untick', 'projects/checklist-progress', { table: 'project_course_checklist_progress', id: 1821, before: { completed: true }, query: { id: '1821' }, body: { completed: false } }, { completed: false, completedAt: null, completedBy: null }],
  ['the same by the number of the mark: only a note', 'projects/checklist-progress', { table: 'project_course_checklist_progress', id: 1821, before: { completed: true }, query: { id: '1821' }, body: { notes: 'Another note' } }, { notes: 'Another note' }],

  ['untick a participant\'s item in the checklist', 'participants/checklist-items', { table: 'project_participants_course_checklist_progress', id: 1822, body: { participantId: 1401, checklistItemId: 1751, projectId: 1301, completed: false } }, { completed: false, completedAt: null, completedBy: null }],
  ['tick a participant\'s item in the person\'s window', 'participants/checklist-items', { table: 'project_participants_course_checklist_progress', id: 1822, before: { completed: false, completedAt: null, completedBy: null }, body: { participantId: 'own-person', checklistItemId: 1751, projectId: 1301, completed: true } }, { completed: true, completedAt: NOW, completedBy: 'own-person' }],
  ['a participant\'s note, emptied', 'participants/checklist-items', { table: 'project_participants_course_checklist_progress', id: 1822, before: { completed: false, completedAt: null, completedBy: null }, body: { participantId: 1401, checklistItemId: 1751, projectId: 1301, completed: false, notes: '' } }, { notes: null }],

  ['another highlight in the notes of a day', 'projects/daily-training-notes', { method: 'POST', table: 'daily_training_notes', id: 1961, before: { keyHighlights: ['A highlight'], challenges: ['A challenge'] }, query: { projectId: '1301', date: '2027-01-05' }, body: { keyHighlights: ['A highlight', 'Another'], challenges: ['A challenge'] } }, { keyHighlights: ['A highlight', 'Another'] }],
  ['only the highlights of a day', 'projects/daily-training-notes', { table: 'daily_training_notes', id: 1961, before: { keyHighlights: ['A highlight'], challenges: ['A challenge'] }, query: { projectId: '1301', date: '2027-01-05' }, body: { keyHighlights: ['Another'] } }, { keyHighlights: ['Another'] }],
  ['the last challenge of a day taken away', 'projects/daily-training-notes', { table: 'daily_training_notes', id: 1961, before: { keyHighlights: ['A highlight'], challenges: ['A challenge'] }, query: { projectId: '1301', date: '2027-01-05' }, body: { challenges: [] } }, { challenges: [] }],

  ['a room', 'rooms/[id]', { table: 'rooms', id: 1851, query: { id: '1851' }, body: { name: 'Another room', location: '', capacity: '30', type: 'Virtual', roomType: 'Lab', status: 'Maintenance', notes: 'Another note', trainingRecipientId: 1101 } }, { name: 'Another room', location: null, capacity: 30, type: 'Virtual', roomType: 'Lab', status: 'Maintenance', notes: 'Another note' }],
  ['only a room\'s name', 'rooms/[id]', { table: 'rooms', id: 1851, query: { id: '1851' }, body: { name: 'Another room' } }, { name: 'Another room' }],

  ['the days of a training plan', 'training-plans/update', { table: 'training_plans', id: 1831, before: { status: 'active' }, body: { id: 1831, curriculumId: 1801, title: 'Training Plan for Own curriculum', description: '2-day training plan', totalDays: 2, days: [{ dayTitle: 'Day 1', modules: [] }, { dayTitle: 'Day 2', modules: [] }] } }, { title: 'Training Plan for Own curriculum', description: '2-day training plan', totalDays: 2 }],
  ['only a training plan\'s title', 'training-plans/update', { table: 'training_plans', id: 1831, body: { id: 1831, title: 'Another title' } }, { title: 'Another title' }],
  ['a curriculum\'s topics', 'curriculums/updateCurriculum', { table: 'curriculums', id: 1801, body: { id: 1801, name: 'Own curriculum', selectedCourses: [1701], selectedTopicIds: [1602] } }, {}],
  ['a curriculum\'s name', 'curriculums/update', { table: 'curriculums', id: 1801, body: { id: 1801, title: 'Another name' } }, { title: 'Another name' }],
  ['a sub-organization\'s description is emptied', 'organization/sub-organizations/[id]', { table: 'sub_organizations', id: 1001, query: { id: '1001' }, before: { title: 'Own place', description: 'Old' }, body: { title: 'Own place', description: '' } }, { description: null }],
  ['an organization\'s name is sent empty', 'organization/update-organization', { method: 'POST', table: 'organizations', id: 'own-org', before: { title: 'Own', description: 'Old', info: { address: null, phone: '1', email: null, website: null } }, body: { organizationName: '', description: 'New', phone: '1' } }, { description: 'New' }],
  ['a sub-organization\'s name', 'organization/sub-organizations/[id]', { table: 'sub_organizations', id: 1001, query: { id: '1001' }, body: { title: 'Another name' } }, { title: 'Another name' }],

  ['a project\'s state on its card', 'projects/updateProject', { table: 'projects', id: 1301, body: { id: 1301, projectStatus: 'archived' } }, { projectStatus: 'archived' }],
  ['a project\'s tags', 'projects/updateProject', { table: 'projects', id: 1301, body: { id: 1301, tags: '["a"]' } }, { tags: '["a"]' }],
  ['a project\'s time zone', 'projects/update-project-settings', { table: 'project_settings', id: 1311, body: { projectId: 1301, timezone: 'America/Toronto' } }, { timezone: 'America/Toronto' }],
  ['a need of a project', 'needs-analysis/index', { method: 'POST', table: 'project_needs_analysis', id: 1963, query: { projectId: '1301' }, body: { desiredOutcome: 'Another outcome' } }, { desiredOutcome: 'Another outcome' }],
  ['an item of the parking lot is resolved', 'projects/parking-lot', { table: 'parking_lot_items', id: 1621, query: { projectId: '1301', id: '1621' }, before: { solvedDate: null }, body: { status: 'resolved' } }, { status: 'resolved', solvedDate: NOW }],

  ['an instructor is no longer active', 'instructors/updateInstructor', { table: 'instructors', id: 1501, body: { id: 1501, status: 'inactive' } }, { status: 'inactive' }],
  ['a training recipient\'s name', 'training-recipients/update', { table: 'training_recipients', id: 1101, before: { deletedAt: null }, body: { id: 1101, name: 'Another name' } }, { name: 'Another name' }],
  ['a training recipient is archived', 'training-recipients/update', { table: 'training_recipients', id: 1101, before: { deletedAt: null }, body: { id: 1101, status: 'archived' } }, { status: 'archived' }],
  ['a tool\'s address', 'organization-tools/[id]', { table: 'organization_tools', id: 1861, query: { id: '1861' }, body: { name: 'Own tool', toolType: 'LMS', toolUrl: '', toolDescription: 'Another' } }, { toolType: 'LMS', toolUrl: null, toolDescription: 'Another' }],
  ['a person\'s access to a tool', 'participants/[participantId]/tool-access/[toolAccessId]', { table: 'toolAccesses', id: 1862, query: { participantId: 'own-person', toolAccessId: '1862' }, body: { tool: 'Own tool', username: 'another', accessCode: 'another' } }, { username: 'another', accessCode: 'another' }],

  ['a participant\'s notes', 'participants/updateParticipant', { method: 'POST', table: 'participants', id: 'own-person', body: { participantId: 'own-person', updates: { firstName: 'Own', lastName: 'person', email: 'own-person@example.test', participantStatus: 'active', participantType: null, notes: 'Another note' } } }, { participantType: null, notes: 'Another note' }],
  ['a participant role\'s name', 'participant-roles/[id]', { table: 'sub_organization_participant_role', id: 1201, query: { id: '1201' }, body: { title: 'Another role' } }, { title: 'Another role' }],
  ['a participant role\'s description is emptied', 'participant-roles/[id]', { table: 'sub_organization_participant_role', id: 1201, query: { id: '1201' }, before: { title: 'Own role', description: 'Old' }, body: { title: 'Own role', description: null } }, { description: null }],
  ['a role\'s state is sent empty', 'participant-roles/[id]', { table: 'sub_organization_participant_role', id: 1201, query: { id: '1201' }, before: { title: 'Own role', isActive: true }, body: { title: 'Own role', description: 'New', isActive: null } }, { description: 'New' }],
  ['a tool gets no name', 'organization-tools/[id]', { table: 'organization_tools', id: 1861, query: { id: '1861' }, body: { toolType: 'LMS' } }, { toolType: 'LMS' }],
  ['a topic\'s name', 'topics/[id]', { table: 'topics', id: 1601, query: { id: '1601' }, body: { title: 'ANOTHER' } }, { title: 'ANOTHER' }],
  ['a topic\'s name in a project', 'projects/[projectId]/topics/[topicId]', { table: 'topics', id: 1601, query: { projectId: '1301', topicId: '1601' }, body: { title: 'Another' } }, { title: 'ANOTHER' }],
  ['a person\'s first name in the owner console', 'internal/organizations/[id]/users/[userId]', { table: 'user', id: 'own-user', query: { id: 'own-org', userId: 'own-user' }, body: { firstName: 'Another' } }, { firstName: 'Another', name: 'Another user' }],
  ['a person\'s telephone number', 'user/profile', { table: 'user', id: 'own-user', before: { info: { bio: 'Kept', phone: '1' } }, body: { phone: '2' } }, { info: { bio: 'Kept', phone: '2' } }],

  ['the notes of an activity', 'courses/updateActivity', { table: 'activities', id: 1721, body: { id: 1721, content: 'Another' } }, { content: 'Another' }],
  ['a module\'s name', 'courses/db-update-module', { method: 'POST', table: 'modules', id: 1711, body: { moduleId: 1711, editedModule: { title: 'Another module' } } }, { title: 'Another module' }],
  ['an item of a course\'s checklist', 'courses/checklist-items', { table: 'course_checklist_items', id: 1751, query: { id: '1751' }, body: { title: 'Another item' } }, { title: 'Another item' }],
  ['an item of a curriculum\'s checklist', 'curriculums/checklist-items', { table: 'curriculum_checklist_items', id: 1812, query: { id: '1812' }, body: { title: 'Another item' } }, { title: 'Another item' }],
  ['a welcome activity', 'supportActivities/update', { table: 'supportActivities', id: 1811, body: { id: 1811, curriculumId: 1801, title: 'Another', duration: null } }, { title: 'Another', duration: null }],
  ['an assessment is switched off', 'score-cards/updateAssessment', { table: 'course_assessments', id: 1761, body: { id: 1761, isActive: false } }, { isActive: false }],
  ['a survey\'s title', 'curriculum-surveys/update', { table: 'curriculum_surveys', id: 1813, before: { surveyType: 'pre_training', provider: 'google_forms', providerConfig: {} }, body: { id: 1813, title: 'Another survey' } }, { title: 'Another survey' }],
  ['a session moved in the calendar', 'calendar/db-update-event', { method: 'POST', table: 'events', id: 1951, body: { eventId: 1951, event: { start: '2027-01-06T10:00:00.000Z', end: '2027-01-06T11:00:00.000Z' } } }, { start: new Date('2027-01-06T10:00:00.000Z'), end: new Date('2027-01-06T11:00:00.000Z') }]
];

/** Starts with the full record and saves. The answer, and the record before and after it */
async function saved(path, { table, id, method = 'PUT', query, body, before }) {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  try {
    const { default: route } = await import(new URL(`${path}.js`, API));
    store = createSchemaDb({ ...twoOrganizations(), calendar_integrations: [] }); // nothing is sent to a calendar
    const row = store.tables[table].find((found) => found.id === id);
    assert.ok(row, `there is no ${table} ${id}`);
    fillRow(table, row);
    Object.assign(row, structuredClone(before));
    const was = structuredClone(row);
    // As a browser sends it
    const res = await callRoute(route, method, { query, body: JSON.parse(JSON.stringify(body)), cookies: { workos_user_id: 'own-workos-user' }, orgContext: structuredClone(OWN_CONTEXT) });
    return { res, was, now: store.tables[table].find((found) => found.id === id) };
  } finally {
    mock.timers.reset();
  }
}

for (const [what, path, save, expected] of CASES) {
  test(`${what}: the rest stays (${path})`, async () => {
    const { res, was, now } = await saved(path, save);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const changed = Object.fromEntries(Object.keys(now).filter((name) => !WHO_AND_WHEN.has(name) && JSON.stringify(now[name]) !== JSON.stringify(was[name])).map((name) => [name, now[name]]));
    assert.deepEqual(changed, expected);
  });
}

// ---------- a text that is emptied ----------

/** The texts of a table that may be empty, by the schema */
const textsOf = (table) => Prisma.dmmf.datamodel.models.find(({ name }) => name[0].toLowerCase() + name.slice(1) === table).fields
  .filter(({ type, kind, isList, isRequired, name }) => type === 'String' && kind === 'scalar' && !isList && !isRequired && !WHO_AND_WHEN.has(name)).map(({ name }) => name);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** The request with this text in it, wherever it has a record: some screens send the record in one of their fields */
const withText = (body, name, value) => ({ ...Object.fromEntries(Object.entries(body).map(([key, one]) => [key, isRecord(one) ? withText(one, name, value) : one])), [name]: value });

const STAYS_WITHOUT_ONE = new Set([
  'courses/updateCourse version ""', 'courses/updateCourse version null', // on purpose: a course always has one
  // No screen does this; the page of the topics empties them with topics/[id]
  'projects/[projectId]/topics/[topicId] description null', 'projects/[projectId]/topics/[topicId] icon null',
]);

test('a text that a route saves can be emptied: with an empty text, as a field sends it, and with null', async (t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that a route doesn't take
  const [tried, kept] = [new Set(), []];
  for (const [path, save] of new Map(CASES.map(([, path, save]) => [path, save]))) {
    for (const name of textsOf(save.table)) {
      const send = (value) => saved(path, { ...save, body: withText(save.body, name, value) });
      const { res, now } = await send('Another text');
      if (res.statusCode !== 200 || now[name] !== 'Another text') continue; // it doesn't save this one, or not any text
      tried.add(`${path} ${name}`);
      for (const empty of ['', null]) {
        const { res: answer, was, now: after } = await send(empty);
        if (answer.statusCode === 200 && after[name] === was[name]) kept.push(`${path} ${name} ${JSON.stringify(empty)}`);
      }
    }
  }
  assert.ok(tried.size > 60, `only ${tried.size} texts were tried`);
  assert.deepEqual(kept.filter((one) => !STAYS_WITHOUT_ONE.has(one)), [], 'these keep the old text and say it was saved');
  assert.deepEqual([...STAYS_WITHOUT_ONE].filter((one) => !kept.includes(one)), [], 'these can be emptied now: take them off the list');
});

test('the days of a training plan: kept when they aren\'t sent, replaced when they are', async () => {
  const { default: route } = await import(new URL('training-plans/update.js', API));
  store = createSchemaDb(twoOrganizations());
  const days = () => store.tables.training_plan_days.filter(({ trainingPlanId }) => trainingPlanId === 1831);
  const save = (body) => callRoute(route, 'PUT', { body: { id: 1831, title: 'Plan', ...body }, orgContext: structuredClone(OWN_CONTEXT) });
  const before = structuredClone(days());
  assert.ok(before.length > 0);
  assert.equal((await save({})).statusCode, 200);
  assert.deepEqual(days(), before);
  assert.equal((await save({ days: [{ dayTitle: 'Another day', modules: [] }] })).statusCode, 200);
  assert.deepEqual(days().map(({ dayTitle }) => dayTitle), ['Another day']);
  assert.equal((await save({ days: [] })).statusCode, 200);
  assert.deepEqual(days(), []);
});

test('a login for a tool still needs its tool, name and code', async () => {
  const { default: route } = await import(new URL('participants/[participantId]/tool-access/[toolAccessId].js', API));
  const full = { tool: 'Tool', username: 'name', accessCode: 'code' };
  for (const name of Object.keys(full)) {
    store = createSchemaDb(twoOrganizations());
    const before = structuredClone(store.tables.toolAccesses);
    const res = await callRoute(route, 'PUT', { query: { participantId: 'own-person', toolAccessId: '1862' }, body: { ...full, [name]: undefined }, orgContext: structuredClone(OWN_CONTEXT) });
    assert.deepEqual([res.statusCode, res.body.code, store.tables.toolAccesses], [400, 'VALIDATION_ERROR', before], name);
  }
});

// Routes that set what their own action says (an order, a role, a switch, a state) and can't empty another field.
// topics/index makes a topic: one that was deleted comes back as the new one that was typed
const FIXED_FIELDS = `
  admin/roles/[id]/permissions admin/users/[id]/app-role admin/users/[id]/permissions
  courses/bulk-role-assignments courses/clear-duration-override courses/course-objectives courses/db-delete-module courses/db-update-activities-order
  courses/db-update-module-content courses/instructors courses/manage-module-role-assignments courses/manage-role-assignments courses/module-objectives
  courses/update-activity-order courses/update-module-level courses/update-module-order courses/updateModuleDuration courses/versions/create-draft courses/versions/publish
  curriculum-surveys/delete curriculums/archive events/save-module-progress events/sync-course-progress
  internal/organizations/[id]/change-plan internal/role-permissions internal/subscription-limits notifications/mark-read
  participants/bulk-assign-role participants/import-csv participants/update-note
  projects/daily-focus projects/db-delete-project projects/instructors
  projects/update-group
  score-cards/configureCurriculumOverride score-cards/configureProjectOverride score-cards/overrideScore score-cards/recordScore score-cards/toggleAssessmentForProject
  subscriptions/change-plan supportActivities/delete topics/index training-recipients/delete
`.trim().split(/\s+/);

test('every route that updates a record with what it is sent has a case above', () => {
  const updates = readdirSync(API, { recursive: true }).filter((file) => file.endsWith('.js')).filter((file) => {
    const code = readFileSync(new URL(file, API), 'utf8');
    return /\breq\.body\b/.test(code) && /(\.(update|upsert)|scopedUpdate|updateOwn\w+)\(/.test(code);
  }).map((file) => file.slice(0, -'.js'.length));
  const known = new Set([...CASES.map(([, path]) => path), ...FIXED_FIELDS]);
  assert.deepEqual(updates.filter((path) => !known.has(path)), [], 'save with a part of the fields in CASES, and see that the rest stays (src/lib/api/partialUpdate.js helps)');
  assert.deepEqual([...known].filter((path) => !updates.includes(path)), [], 'these are gone: take them out of the lists');
});
