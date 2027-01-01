// Run with: node --test tests/unit/courseChangesRefresh.test.mjs
// The course list in the shared cache (store/api/courseApi.js). The course list and everything about
// project 7 are on the screen; everything about project 2 was looked at before and is saved. Each change
// to a course is made on the real store, and only the answers that show what it changed may be asked for
// again. A course doesn't know its projects, so a change to what it shows is named for every project.
// The screens get the same answers, messages and errors from it as from the old store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

const asked = [];
let refuse = null; // while set, a change is answered with this refusal
const courses = [{ id: 1, title: 'Made-up course', version: 1, isActive: true }, { id: 2, title: 'Other course', version: 1, isActive: true }];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.split('/').pop();
  const body = ['GET', undefined].includes(request.method) ? {} : await request.clone().json().catch(() => ({}));
  const id = Number(body.projectId ?? url.searchParams.get('projectId') ?? Number(url.searchParams.get('groupId')) / 10);
  asked.push(`${request.method ?? 'GET'} ${name}`);
  if (refuse && request.method !== 'GET') return Response.json(refuse.body, { status: refuse.status });
  const course = Number(url.searchParams.get('id') ?? body.id);
  const answer = {
    fetchCourses: () => courses,
    createCourse: () => ({ success: true, message: 'Course created successfully', course: { id: 3, title: body.title }, courseId: 3 }),
    updateCourse: () => ({ success: true, course: { id: course, title: body.title } }),
    deleteCourse: () => ({ success: true, courseId: course }),
    deactivateCourse: () => ({ success: true, course: { id: course, title: 'Made-up course', isActive: false } }),
    activateCourse: () => ({ success: true, course: { id: course, title: 'Made-up course', isActive: true } }),
    fetchProjectAgenda: () => ({ success: true, data: { projectInfo: { id }, groups: [], events: [], instructors: [] } }),
    fetchProjectSettings: () => ({ success: true, data: { project: { id }, settings: {} } }),
    'fetch-group-curriculums': () => ({ success: true, group: { id: id * 10, project: { id } }, curriculums: [] }),
    fetchCurriculums: () => [],
    'checklist-progress': () => []
  }[name]?.() ?? { success: true, data: {}, participants: [], roles: [] };
  return Response.json(answer);
};
const rest = async () => { for (let i = 0; i < 12; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('a change to a course refreshes what shows it', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const courseApi = await load('store/api/courseApi.js');
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const { currentProjectSet } = await load('store/entities/settingsSlice.js');
  globalThis.window = globalThis;
  const api = { ...projectApi.endpoints, ...courseApi.courseApi.endpoints };
  const list = () => api.getCourses.select()(store.getState()).data;

  const questions = (id) => ({
    agenda: api.getProjectAgenda.initiate(id), settings: api.getProjectSettings.initiate(id),
    checklist: api.getProjectChecklist.initiate(id), 'group courses': api.getGroupCurriculums.initiate({ groupId: id * 10 }),
    people: api.getProjectParticipants.initiate(id)
  });
  const PROJECT = ['agenda', 'settings', 'checklist', 'group courses', 'people'];

  // [the change, what is asked for again of what is open, what is no longer kept of project 2]
  const changes = {
    'new course': [() => courseApi.createCourse({ title: 'New' }), ['courses'], []],
    'course edited': [() => courseApi.updateCourse({ id: 1, title: 'New' }), ['courses', 'curriculums', ...PROJECT], PROJECT],
    'course deleted': [() => courseApi.deleteCourse(1), ['courses', 'curriculums', ...PROJECT], PROJECT],
    'course deactivated': [() => courseApi.deactivateCourse(1), ['courses', 'curriculums', ...PROJECT], PROJECT],
    'course activated': [() => courseApi.activateCourse(9), ['courses', 'curriculums', ...PROJECT], PROJECT],
    'a screen that saves a course by itself': [() => courseApi.courseSaved('1'), ['courses', 'curriculums', ...PROJECT], PROJECT],
    'a screen that copies a course by itself': [() => courseApi.coursesAdded(), ['courses'], []]
  };

  const saved = (key) => store.getState().projectApi.queries[key];
  for (const [change, [make, again, gone]] of Object.entries(changes)) {
    store.dispatch(projectApi.util.resetApiState());
    const ask = async (id, more = {}) => { store.dispatch(currentProjectSet(id)); const all = Object.entries({ ...questions(id), ...more }).map(([name, question]) => [name, store.dispatch(question)]); await rest(); return all; };
    const before = await ask(2);
    for (const [, question] of before) question.unsubscribe();
    const open = await ask(7, { courses: api.getCourses.initiate(), curriculums: api.getCurriculums.initiate() });
    const at = new Map(open.map(([name, { queryCacheKey }]) => [name, saved(queryCacheKey).requestId]));
    await store.dispatch(make());
    await rest();
    assert.deepEqual(open.filter(([name, { queryCacheKey }]) => saved(queryCacheKey).requestId !== at.get(name)).map(([name]) => name).sort(), [...again].sort(), `${change}: asked for again`);
    assert.deepEqual(before.filter(([, { queryCacheKey }]) => !saved(queryCacheKey)).map(([name]) => name).sort(), [...gone].sort(), `${change}: no longer kept of the other project`);
    for (const [, question] of open) question.unsubscribe();
  }

  await t.test('the list is asked for once when a page opens, and a change shows at once', async () => {
    store.dispatch(projectApi.util.resetApiState());
    asked.length = 0;
    const shown = store.dispatch(api.getCourses.initiate());
    await rest();
    assert.deepEqual(asked, ['GET fetchCourses']);
    const titles = () => list().map(({ title }) => title).join();
    const answers = [titles()];
    const stop = store.subscribe(() => { if (titles() !== answers.at(-1)) answers.push(titles()); });
    await store.dispatch(courseApi.updateCourse({ id: 2, title: 'Renamed' }));
    await rest();
    // The saved course first, as the old store did, then the list as the server has it
    stop();
    assert.deepEqual(answers, ['Made-up course,Other course', 'Made-up course,Renamed', 'Made-up course,Other course']);
    store.dispatch(courseApi.courseVersionChanged({ courseId: 1, version: 4 }));
    assert.equal(list()[0].version, 4);
    shown.unsubscribe();
  });

  await t.test('the screens get the same answers, messages and errors', async () => {
    store.dispatch(projectApi.util.resetApiState());
    const message = () => store.getState().snackbar.message;
    assert.deepEqual(await store.dispatch(courseApi.createCourse({ title: 'New' })), { success: true, courseId: 3, message: 'Course created successfully' });
    assert.equal(await store.dispatch(courseApi.updateCourse({ id: 1, title: 'New' })), true);
    assert.equal(message(), 'Course updated successfully');

    refuse = { status: 400, body: { success: false, message: 'Course code is required' } };
    assert.deepEqual(await store.dispatch(courseApi.createCourse({})), { success: false, error: 'Course code is required' });
    await assert.rejects(store.dispatch(courseApi.deleteCourse(1)), { message: 'Course code is required' });
    await assert.rejects(store.dispatch(courseApi.deactivateCourse(1)), { message: 'Course code is required' });
    await assert.rejects(store.dispatch(courseApi.activateCourse(1)), { message: 'Course code is required' });
    // Over the plan's limit: the plan dialog opens, as for the app's other requests, and the form says why
    const shown = [];
    const { planDialog } = await load('utils/planLimits.js');
    t.mock.method(planDialog, 'open', async (refusal) => { shown.push(refusal); });
    refuse = { status: 403, body: { error: 'Resource limit exceeded', message: 'Your plan allows 10 courses' } };
    assert.deepEqual(await store.dispatch(courseApi.createCourse({})), { success: false, error: 'Your plan allows 10 courses' });
    assert.deepEqual(shown, [{ ...refuse.body, _limitHandled: true }]);
    refuse = { status: 403, body: { error: 'Version locked', message: 'This version is locked' } };
    // Shows its own message, doesn't throw. Its answer keeps the window for the author's name open
    assert.equal(await store.dispatch(courseApi.updateCourse({ id: 1 })), false);
    assert.equal(message(), 'This version is locked');
    refuse = { status: 500, body: { error: 'Internal server error', code: 'INTERNAL_ERROR' } };
    await store.dispatch(courseApi.updateCourse({ id: 1 }));
    assert.equal(message(), 'Failed to update course');
    await assert.rejects(store.dispatch(courseApi.deleteCourse(1)), { message: 'Failed to delete course' });
    refuse = { status: 200, body: { success: false, message: 'Still in use' } };
    await assert.rejects(store.dispatch(courseApi.deleteCourse(1)), { message: 'Still in use' });
    refuse = null;
  });
});
