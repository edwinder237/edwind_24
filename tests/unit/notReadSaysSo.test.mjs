// Run with: node --test tests/unit/notReadSaysSo.test.mjs
// What couldn't be read says so and can be asked again. It is never shown as empty: where a save sends the whole, an
// empty one would take the place of what is really there. The screens are the real ones, the network is a stand-in. Its
// failures are a 400: after a 500 the app asks again by itself for six seconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { React, act, load, drawInApp, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

globalThis.self = globalThis; // for next/link

let reads; // what the server gives to read
let failing; // the names that it can't give
let asked; // how often each was asked
let sent; // the changes
globalThis.fetch = async (request, init) => {
  const { url, method } = request.url ? request : { url: request, method: init?.method ?? 'GET' };
  const name = new URL(url, 'http://made-up.test').pathname.split('/').pop();
  if (method !== 'GET' && !['fetchSingle', 'getByCurriculum'].includes(name)) { sent.push(name); return Response.json({ success: true }); }
  asked[name] = (asked[name] ?? 0) + 1;
  return failing.has(name) ? Response.json({ error: 'Made up' }, { status: 400 }) : Response.json(reads[name] ?? []);
};
const { default: axios } = await load('utils/axios.js');
axios.defaults.adapter = async (config) => {
  config.retryCount = config.maxRetries;
  const answer = await fetch(config.url, { method: config.method.toUpperCase() });
  const response = { status: answer.status, data: await answer.json(), headers: {}, config };
  if (answer.ok) return response;
  throw Object.assign(new Error('failed'), { config, response });
};
const { store } = await load('store/index.js');
const { projectApi } = await load('store/api/projectApi.js');
const PROJECT = 'sections/apps/project-manager/Poject-page/';
const NEW_PROJECT = 'sections/apps/project-manager/projects-list/';

const rest = () => act(() => new Promise((done) => { setTimeout(done, 30); }));
const wordsIn = (children) => React.Children.toArray(children).map((child) => (typeof child === 'object' ? wordsIn(child.props.children) : child)).join('');
const notices = () => shown('Alert').filter(({ severity }) => severity === 'error').map((notice) => ({ words: wordsIn(notice.children), again: notice.action?.props.onClick }));
const screen = () => ['Typography', 'Alert', 'TableCell', 'Button'].flatMap((name) => shown(name).map(({ children }) => wordsIn(children))).join(' | ');
const button = (words) => shown('Button').find(({ children }) => wordsIn(children) === words);

test.beforeEach((t) => {
  t.mock.method(console, 'error', () => {});
  [reads, failing, asked, sent] = [{}, new Set(), {}, []];
  store.dispatch(projectApi.util.resetApiState());
});

/** Draws it while the named answer fails, expects the notice and no word of an empty list, then asks again */
const saysSo = async (t, { file, name, what, never, query, props, answers = {}, open }) => {
  reads = answers;
  failing.add(name);
  await drawInApp(t, file, query, props, { back() {} });
  await rest();
  if (open) { await open(); await rest(); }
  const notice = () => notices().find(({ words }) => words.startsWith(what));
  assert.ok(notice(), `says so: ${screen()} (asked: ${JSON.stringify({ asked, sent })})`);
  assert.doesNotMatch(screen(), never);
  const before = asked[name];
  assert.ok(before <= 3, `asked ${before} times`);
  failing.clear();
  await act(async () => notice().again());
  await rest();
  assert.equal(asked[name], before + 1);
  assert.equal(notice(), undefined, `gone once it is there: ${screen()}`);
};

/** The session of a day, for the screens that show the days of a project */
const session = (more = {}) => ({ id: 3, title: 'Session', start: '2027-01-05T15:00:00.000Z', end: '2027-01-05T16:00:00.000Z', event_groups: [], event_attendees: [], ...more });
const tab = (index) => () => act(async () => shown('Tabs')[0].onChange({}, index));
const CURRICULUM = { fetchSingle: { success: true, curriculum: { id: 7, title: 'Made up', curriculum_courses: [], curriculum_topics: [], supportActivities: [] } }, getCurriculumAssessments: { success: true, assessmentsByCourse: [] }, fetch: { success: true, data: [] } };
const course = { id: 1, title: 'Made up', modules: [] };
const COURSE = { 'manage-role-assignments': { assignments: [], availableRoles: [] }, getCourseAssessments: { assessments: [] }, instructors: { success: true, instructors: [] }, unified: { courses: [], modules: [], roles: [], assignments: [] } };

for (const [title, one] of Object.entries({
  'the curriculums': { file: 'pages/curriculums/index.js', name: 'fetchCurriculums', what: 'The curriculums', never: /No Curriculums|Create First/ },
  'the support activities': { file: 'components/curriculum/SupportActivitiesManager.js', name: 'getByCurriculum', what: 'The support activities', never: /No Support/, props: { curriculumId: 7, onRead() {} }, answers: { getByCurriculum: { success: true, supportActivities: [] } } },
  'the checklist of a curriculum': { file: 'components/curriculum/CurriculumChecklistManager.js', name: 'checklist-items', what: 'The checklist', never: /No |\(0\)/, props: { curriculumId: 7 } },
  'the surveys of a curriculum': { file: 'components/curriculum/surveys/CurriculumSurveyManager.js', name: 'list', what: 'The surveys', never: /No |yet/, props: { curriculumId: 7 }, answers: { list: { success: true, surveys: [] } } },
  'the instructors of a course': { file: 'sections/apps/courses/components/settings/InstructorSettings.js', name: 'instructors', what: 'The instructors', never: /No instructors|First/, props: { courseId: 1 }, answers: { instructors: { success: true, instructors: [] } } },
  'the training recipients to choose': { file: `${NEW_PROJECT}TrainingRecipientPicker.js`, name: 'fetchTrainingRecipients', what: 'The training recipients', never: /No /, props: { handleTrainingRecipientChange() {} } },
  'the instructors to choose': { file: `${NEW_PROJECT}InstructorPicker.js`, name: 'fetchInstructors', what: 'The instructors', never: /No /, props: { handleInstructorChange() {} } },
  'the curriculums to choose': { file: `${NEW_PROJECT}CurriculumPicker.js`, name: 'fetchCurriculums', what: 'The curriculums', never: /No /, props: { handleCurriculumChange() {} }, answers: { fetchCurriculums: [{ id: 1, title: 'Made up', isDefault: true }] } },
  'the checklist of a project': { file: `${PROJECT}Project-Checklist-tab/index.js`, name: 'checklist-progress', what: 'The checklist', never: /No |of 0/, props: { projectId: 7, styles: {} } },
  'the parking lot': { file: `${PROJECT}ParkingLot/index.js`, name: 'parking-lot', what: 'The parking lot', never: /No items/, query: { id: '7' } },
  'the curriculums of a group': { file: `${PROJECT}Groups/CurriculumManageDialog.js`, name: 'fetch-group-curriculums', what: "The group's curriculums", never: /No curriculums assigned/, props: { open: true, onClose() {}, group: { id: 3, groupName: 'Morning' } }, answers: { 'fetch-group-curriculums': { success: true, curriculums: [] }, 'fetch-available-curriculums': { success: true, availableCurriculums: [] } } },
  'the curriculums that a group can have': { file: `${PROJECT}Groups/CurriculumManageDialog.js`, name: 'fetch-available-curriculums', what: 'The available curriculums', never: /No curriculums available/, props: { open: true, onClose() {}, group: { id: 3, groupName: 'Morning' } }, answers: { 'fetch-group-curriculums': { success: true, curriculums: [] }, 'fetch-available-curriculums': { success: true, availableCurriculums: [] } } },
  'the roles of a course': { file: 'sections/apps/courses/components/content/CourseSyllabus.js', name: 'manage-role-assignments', what: 'The roles', never: /No roles/, props: { course, modules: [] }, answers: COURSE },
  'the assessments of a course': { file: 'sections/apps/courses/components/content/CourseSyllabus.js', name: 'getCourseAssessments', what: 'The assessments', never: /No assessment/i, props: { course, modules: [] }, answers: COURSE }
})) test(`${title}: not read is not none`, (t) => saysSo(t, one));

test('a training plan that could not be read can be neither changed nor saved', async (t) => {
  await saysSo(t, {
    file: 'pages/curriculums/edit/[id].js', name: 'fetch', what: 'The training plan', never: /Save Plan|No courses assigned to this curriculum$/,
    query: { id: '7' }, answers: CURRICULUM, open: tab(3)
  });
  assert.match(screen(), /Save Plan/);
});

test('the curriculums of a course are not saved when they could not be read', async (t) => {
  await saysSo(t, {
    file: 'sections/apps/courses/components/content/CourseSyllabus.js', name: 'curriculum-assignments', what: 'The curriculums', never: /No curriculums/,
    props: { course, modules: [] }, answers: { 'curriculum-assignments': { availableCurriculums: [], courseCurriculums: [] } },
    open: async () => {
      await act(async () => button('Manage Curriculums').onClick());
      await rest();
      assert.equal(button('Save Changes').disabled, true);
    }
  });
  assert.equal(button('Save Changes').disabled, false);
});

test('the notes of the days: each save sends the whole day, so there is nothing to write in before they were read', async (t) => {
  const { eventsReceived } = await load('store/entities/eventsSlice.js');
  store.dispatch(eventsReceived([session()]));
  t.after(() => store.dispatch(eventsReceived([])));
  await saysSo(t, {
    file: `${PROJECT}Overview-tab/DailyNotes.js`, name: 'daily-training-notes', what: 'The daily notes', never: /Key Highlights|entries/,
    query: { id: '7' }, props: { project: { id: 7, title: 'Made up' } }
  });
  assert.match(screen(), /Key Highlights/);
});

test('the needs analysis: its causes and metrics are saved as whole lists, so none can be added before it was read', async (t) => {
  await saysSo(t, {
    file: `${PROJECT}Overview-tab/ModernOverviewTab.js`, name: 'needs-analysis', what: 'The needs analysis', never: /Add Cause|Add Metric/,
    query: { id: '7' }, answers: { 'needs-analysis': { success: true, data: null }, fetchProjectAgenda: { success: true, data: { projectInfo: { id: 7 }, events: [], groups: [], participants: [] } } }
  });
  assert.match(screen(), /Add Cause.*Add Metric/);
});

test('the focus of a day that could not be read is not "+ Add focus"', async (t) => {
  await store.dispatch(projectApi.util.upsertQueryData('getProjectSettings', 7, { settings: { timezone: 'America/Toronto' } }));
  reads['daily-focus'] = [{ date: '2027-01-05', focus: 'Made up' }];
  failing.add('daily-focus');
  await drawInApp(t, `${PROJECT}Agenda-tab/views/timeline/AgendaTimeline.js`, { id: '7' }, { project: { id: 7, title: 'Made up' }, events: [session()], onEventSelect() {} });
  await rest();
  const again = shown('Typography').filter(({ children }) => /The focus of the day couldn't be loaded/.test(wordsIn(children)));
  assert.deepEqual([again.length, /Add focus/.test(screen())], [1, false], screen());
  failing.clear();
  await act(async () => again[0].onClick({ stopPropagation() {} }));
  await rest();
  assert.match(screen(), /Focus: Made up/);
});

test("a person's note, and what else their window shows, when it could not be read", async (t) => {
  const person = { id: 'p1', firstName: 'Ada', lastName: 'Made-up' };
  reads = { 'get-note': { note: 'What was written' }, fetchProjectAgenda: { success: true, data: { projectInfo: { id: 7 }, events: [], groups: [], participants: [] } } };
  ['get-note', 'checklist-items'].forEach((name) => failing.add(name));
  await drawInApp(t, `${PROJECT}Participant-Dialog/ParticipantDetailsDrawer.js`, { id: '7' }, { open: true, onClose() {}, participant: { ...person, projectParticipantId: 41 }, projectId: 7 });
  await rest();
  await tab(4)();
  await rest();
  const field = () => shown('TextField').find(({ rows }) => rows === 10);
  assert.deepEqual([notices().map(({ words }) => words.split(" couldn't")[0]), field(), button('Save Note')], [['The note'], undefined, undefined]);
  failing.clear();
  await act(async () => notices()[0].again());
  await rest();
  assert.deepEqual([field().value, button('Save Note').disabled], ['What was written', false]);
});

test('the courses could not be read: the page says so once, and does not ask without end', async (t) => {
  for (const [file, query] of [['pages/courses/index.js', {}], ['pages/courses/[id].js', { id: '1' }]]) {
    [asked, failing] = [{}, new Set(['fetchCourses'])];
    store.dispatch(projectApi.util.resetApiState());
    await drawInApp(t, file, query, {}, { back() {} });
    await rest();
    assert.match(screen(), /couldn't be loaded.*Try again/, file);
    assert.equal(asked.fetchCourses, 1, file);
    failing.clear();
    reads = { ...COURSE, fetchCourses: [course] };
    await act(async () => button('Try again').onClick());
    await rest();
    assert.deepEqual([asked.fetchCourses, button('Try again')], [2, undefined], file);
  }
});

test('the modules of a course could not be read: it does not say that it has none', async (t) => {
  reads = { ...COURSE, fetchCourses: [course] };
  failing.add('getModulesWithActivities');
  await drawInApp(t, 'pages/courses/[id].js', { id: '1' });
  await rest();
  assert.match(screen(), /The modules of this course couldn't be loaded/);
  assert.equal(asked.getModulesWithActivities, 1);
  failing.clear();
  await act(async () => button('Try again').onClick());
  await rest();
  assert.equal(button('Try again'), undefined);
});

test('the list of curriculums still opens when the courses could not be read', async (t) => {
  reads.fetchCurriculums = [];
  failing.add('fetchCourses');
  await drawInApp(t, 'pages/curriculums/index.js');
  await rest();
  await act(async () => button('Create First Curriculum').onClick());
  assert.deepEqual(notices().map(({ words }) => words.split(" couldn't")[0]), ['The courses']);
});

test("a person's role is shown also while the roles to choose from could not be read", async (t) => {
  const Cell = `${PROJECT}Participants/components/ParticipantsTable/components/RoleDropdownCell.js`;
  failing.add('fetchProjectRoles');
  await drawInApp(t, Cell, { id: '7' }, { value: { id: 5, title: 'Made-up role' }, row: { original: { participant: { id: 'p1' } } } });
  await rest();
  assert.equal(shown('Select').length + shown('FormControl').length > 0, true);
  const select = shown('FormControl')[0].children.find(({ props }) => props.renderValue).props;
  assert.equal(select.renderValue(''), 'Made-up role');
});
