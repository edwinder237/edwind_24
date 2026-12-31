// Run with: node --test tests/unit/courseContentRefresh.test.mjs
// A course's modules and activities in the shared cache (store/api/courseContentApi.js). The course list,
// course 1's modules, course 2's modules and everything about project 7 are on the screen. Each change is
// made on the real store, as the course page makes it: what it changed shows at once, then only the answers
// that show it are asked for again, with the same requests and messages as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

let sent = [];
let refuse = null;
const stored = () => ({
  1: [{ id: 11, title: 'Module A', courseId: 1, moduleOrder: 1, activities: [{ id: 111, title: 'Activity A1' }, { id: 112, title: 'Activity A2' }] },
    { id: 12, title: 'Module B', courseId: 1, moduleOrder: 2, activities: [] }],
  2: [{ id: 21, title: 'Other module', courseId: 2, moduleOrder: 1, activities: [{ id: 211, title: 'Other activity' }] }]
});
let modules = stored();
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.split('/').pop();
  const method = request.method ?? 'GET';
  const body = method === 'GET' ? {} : await request.clone().json().catch(() => undefined);
  const id = Number(body?.projectId ?? url.searchParams.get('projectId') ?? Number(url.searchParams.get('groupId')) / 10);
  if (method !== 'GET') sent.push([method, `${name}${url.search}`, body]);
  if (refuse && method !== 'GET') return Response.json(refuse.body, { status: refuse.status });
  const answer = {
    fetchCourses: () => [{ id: 1, title: 'Course 1', version: 1 }, { id: 2, title: 'Course 2', version: 1 }],
    getModulesWithActivities: () => ({ modules: modules[url.searchParams.get('courseId')] ?? [] }),
    'db-create-module': () => ({ module: { id: 13 }, courseVersion: 2 }),
    'duplicate-module': () => ({ module: { id: 14, title: 'Module A (copy)', courseId: 1 } }),
    'update-module-level': () => ({ module: { id: body.moduleId, level: body.level } }),
    'db-update-module': () => ({ success: true, courseVersion: 3 }),
    'db-delete-module': () => ({ success: true, courseId: 1, courseVersion: 4 }),
    'update-module-order': () => ({ modules: body.modules }),
    'db-update-module-content': () => ({ success: true }),
    'update-activity-order': () => ({ activities: body.activities }),
    createActivity: () => ({ activity: { id: 113, title: body.title }, courseId: 1, courseVersion: 5 }),
    updateActivity: () => ({ activity: { id: body.id, title: body.title, content: body.content }, courseId: 1 }),
    'checklist-items': () => (method === 'GET' ? [{ id: 31, title: 'Item A', courseId: 1 }, { id: 32, title: 'Item B', courseId: 1 }]
      : method === 'DELETE' ? { message: 'Checklist item deleted successfully' } : { id: Number(url.searchParams.get('id')) || 33, ...body }),
    deleteActivity: () => ({ success: true, courseId: 1 }),
    fetchProjectAgenda: () => ({ success: true, data: { projectInfo: { id }, groups: [], events: [], instructors: [] } }),
    fetchProjectSettings: () => ({ success: true, data: { project: { id }, settings: {} } }),
    'fetch-group-curriculums': () => ({ success: true, group: { id: id * 10, project: { id } }, curriculums: [] }),
    fetchCurriculums: () => [],
    'checklist-progress': () => []
  }[name]?.() ?? { success: true, data: {}, participants: [], roles: [] };
  return Response.json(answer);
};
const rest = async () => { for (let i = 0; i < 12; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('a change to a course\'s content refreshes what shows it', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const { courseApi } = await load('store/api/courseApi.js');
  const content = await load('store/api/courseContentApi.js');
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const { currentProjectSet } = await load('store/entities/settingsSlice.js');
  globalThis.window = globalThis;
  const api = { ...projectApi.endpoints, ...courseApi.endpoints, ...content.courseContentApi.endpoints };
  const shownOf = (courseId) => api.getCourseModules.select(courseId)(store.getState()).data;
  const message = () => store.getState().snackbar.message;

  const PROJECT = ['agenda', 'settings', 'checklist', 'group courses', 'people'];
  const COURSE_1 = ['courses', 'curriculums', 'modules of course 1', ...PROJECT];
  const a1 = { id: 111, title: 'Activity A1' };

  // [the change, what it shows at once in course 1's modules, the requests sent, the message, what is asked for again]
  const changes = {
    'new module': [() => content.addModule(stored()[1], { title: 'New', courseId: 1 }), (m) => m.map(({ id }) => id).join() === '11,12,13',
      [['POST', 'db-create-module', { module: { title: 'New', courseId: 1 } }]], 'Module created successfully', COURSE_1],
    'module copied': [() => content.duplicateModule(11, stored()[1]), (m) => m.at(-1).title === 'Module A (copy)',
      [['POST', 'duplicate-module', { moduleId: 11 }]], 'Module duplicated successfully', COURSE_1],
    'module level': [() => content.updateModuleLevel(12, 'Advanced'), (m) => m[1].level === 'Advanced' && m[1].title === 'Module B',
      [['PUT', 'update-module-level', { moduleId: 12, level: 'Advanced' }]], 'Module level updated to Advanced', COURSE_1],
    'module edited': [() => content.editModule({ id: 12, title: 'Renamed', courseId: 1 }, 12, stored()[1]), (m) => m[1].title === 'Renamed',
      [['POST', 'db-update-module', { editedModule: { id: 12, title: 'Renamed', courseId: 1 }, moduleId: 12 }]], 'Module updated successfully', COURSE_1],
    'module deleted': [() => content.deleteItem(12, stored()[1]), (m) => m.length === 1,
      [['POST', 'db-delete-module', { moduleId: 12 }]], 'Module deleted successfully', COURSE_1],
    'modules reordered': [() => content.updateModulesOrder([stored()[1][1], stored()[1][0]], 1), (m) => m[0].id === 12,
      [['POST', 'update-module-order', { modules: [stored()[1][1], stored()[1][0]], courseId: 1 }]], 'Module order saved successfully', COURSE_1],
    'module text': [() => content.updateModuleContent([{ ...stored()[1][0], JSONContent: { blocks: [] } }, stored()[1][1]], 11, { blocks: [] }), (m) => m[0].JSONContent,
      [['POST', 'db-update-module-content', { editedJSON: { blocks: [] }, selectedModuleId: 11 }]], null, COURSE_1],
    'activities reordered': [() => content.updateActivitiesOrder([{ id: 112 }, a1], 0, 11), (m) => m[0].activities[0].id === 112,
      [['POST', 'update-activity-order', { activities: [{ id: 112 }, a1], moduleId: 11 }]], 'Activity order saved successfully', COURSE_1],
    'new activity': [() => content.createActivity({ moduleId: 12, title: 'New activity' }), (m) => m[1].activities[0]?.id === 113,
      [['POST', 'createActivity', { moduleId: 12, title: 'New activity' }]], 'Activity created successfully', COURSE_1],
    'activity edited': [() => content.updateActivity(111, { title: 'Renamed' }), (m) => m[0].activities[0].title === 'Renamed',
      [['PUT', 'updateActivity', { id: 111, title: 'Renamed' }]], 'Activity updated successfully', COURSE_1],
    'activity deleted': [() => content.deleteActivity(111), (m) => m[0].activities.length === 1,
      [['DELETE', 'deleteActivity?id=111', undefined]], 'Activity deleted successfully', COURSE_1],
    'activity notes': [() => content.saveActivityNotes(111, 'Made-up notes'), (m) => m[0].activities[0].content === 'Made-up notes',
      [['PUT', 'updateActivity', { id: 111, content: 'Made-up notes' }]], null, COURSE_1],
    // A module that is on no screen: every course's modules
    'module on no screen': [() => content.updateModuleLevel(99, 'Beginner'), () => true,
      [['PUT', 'update-module-level', { moduleId: 99, level: 'Beginner' }]], 'Module level updated to Beginner', [...COURSE_1, 'modules of course 2']]
  };

  const saved = (key) => store.getState().projectApi.queries[key];
  for (const [change, [make, showsAtOnce, requests, said, again]] of Object.entries(changes)) {
    store.dispatch(projectApi.util.resetApiState());
    modules = stored();
    store.dispatch(currentProjectSet(7));
    const open = Object.entries({
      agenda: api.getProjectAgenda.initiate(7), settings: api.getProjectSettings.initiate(7), checklist: api.getProjectChecklist.initiate(7),
      'group courses': api.getGroupCurriculums.initiate({ groupId: 70 }), people: api.getProjectParticipants.initiate(7),
      courses: api.getCourses.initiate(), curriculums: api.getCurriculums.initiate(),
      'modules of course 1': api.getCourseModules.initiate(1), 'modules of course 2': api.getCourseModules.initiate(2)
    }).map(([name, question]) => [name, store.dispatch(question)]);
    await rest();
    const at = new Map(open.map(([name, { queryCacheKey }]) => [name, saved(queryCacheKey).requestId]));
    store.dispatch({ type: 'snackbar/closeSnackbar' });
    sent = [];
    let atOnce = false;
    const stop = store.subscribe(() => { if (!atOnce && shownOf(1) && showsAtOnce(shownOf(1))) atOnce = true; });
    await store.dispatch(make());
    stop();
    assert.ok(atOnce, `${change}: shown at once`);
    assert.deepEqual(sent, requests, `${change}: what is sent`);
    if (said) assert.equal(message(), said, `${change}: message`);
    await rest();
    assert.deepEqual(open.filter(([name, { queryCacheKey }]) => saved(queryCacheKey).requestId !== at.get(name)).map(([name]) => name).sort(), [...again].sort(), `${change}: asked for again`);
    for (const [, question] of open) question.unsubscribe();
  }

  await t.test('a new version shows in the list at once', async () => {
    store.dispatch(projectApi.util.resetApiState());
    const list = store.dispatch(api.getCourses.initiate());
    const shown = store.dispatch(api.getCourseModules.initiate(1));
    await rest();
    await store.dispatch(content.addModule(stored()[1], { title: 'New', courseId: 1 }));
    assert.equal(api.getCourses.select()(store.getState()).data[0].version, 2);
    list.unsubscribe(); shown.unsubscribe();
  });

  await t.test('refused: the same messages as before, and an activity dialog stays open', async () => {
    store.dispatch(projectApi.util.resetApiState());
    const shown = store.dispatch(api.getCourseModules.initiate(1));
    await rest();
    refuse = { status: 403, body: { error: 'Version locked', message: 'This version is locked' } };
    for (const make of [() => content.addModule([], { courseId: 1 }), () => content.editModule({ id: 11 }, 11, stored()[1]), () => content.deleteItem(11, stored()[1]),
      () => content.updateActivity(111, {}), () => content.deleteActivity(111)]) {
      store.dispatch({ type: 'snackbar/closeSnackbar' });
      await store.dispatch(make());
      assert.equal(message(), 'This version is locked');
    }
    assert.equal(await store.dispatch(content.createActivity({ moduleId: 11 })), false);
    assert.equal(await store.dispatch(content.updateActivity(111, {})), false);
    refuse = { status: 500, body: {} };
    for (const [make, said] of [[() => content.duplicateModule(11, []), 'Failed to duplicate module'], [() => content.updateModuleLevel(11, 'x'), 'Failed to update module level'],
      [() => content.updateModulesOrder([], 1), 'Failed to update module order'], [() => content.updateActivitiesOrder([], 0, 11), 'Failed to update activity order'],
      [() => content.updateActivity(111, {}), 'Failed to update activity']]) {
      assert.notEqual(await store.dispatch(make()), true);
      assert.equal(message(), said);
    }
    refuse = null;
    shown.unsubscribe();
  });
  await t.test('activity notes refused: the reason, and the notes stay not saved', async () => {
    store.dispatch(projectApi.util.resetApiState());
    const shown = store.dispatch(api.getCourseModules.initiate(1));
    await rest();
    refuse = { status: 403, body: { error: 'Version locked', message: 'This version is locked' } };
    assert.deepEqual(await store.dispatch(content.saveActivityNotes(111, 'Made-up notes')), { saved: false, reason: 'This version is locked' });
    refuse = { status: 400, body: { error: 'Activity not found' } };
    assert.deepEqual(await store.dispatch(content.saveActivityNotes(111, 'x')), { saved: false, reason: 'Activity not found' });
    refuse = null;
    assert.deepEqual(await store.dispatch(content.saveActivityNotes(111, 'x')), { saved: true });
    shown.unsubscribe();

    // The content tab says why and keeps the notes as not saved
    const { readFile } = await import('node:fs/promises');
    const screen = await readFile(new URL('../../src/sections/apps/courses/components/content/CourseContent.js', import.meta.url), 'utf8');
    const save = screen.slice(screen.indexOf('const handleSaveNotes = async'), screen.indexOf('const handleDiscardNotes'));
    assert.match(save, /const \{ saved, reason \} = await dispatch\(saveActivityNotes\(activityId, notes\)\);\s*\/\/[^\n]*\n\s*if \(!saved\) \{\s*dispatch\(openSnackbar\(\{\s*open: true,\s*message: reason,[\s\S]*?\}\)\);\s*return;\s*\}/);
    assert.ok(save.indexOf('return;') < save.indexOf('setUnsavedNotes'), 'marked as saved only after a save');
  });

  await t.test('a course\'s checklist: asked for when the tab opens; a change shows at once and refreshes what shows it', async () => {
    store.dispatch(projectApi.util.resetApiState());
    const items = () => api.getCourseChecklist.select(1)(store.getState()).data;
    store.dispatch(currentProjectSet(7));
    const questions = () => ({
      checklist: api.getProjectChecklist.initiate(7), courses: api.getCourses.initiate(), 'modules of course 1': api.getCourseModules.initiate(1),
      'checklist of course 1': api.getCourseChecklist.initiate(1), 'checklist of course 2': api.getCourseChecklist.initiate(2)
    });
    const checklistChanges = [
      [() => content.createChecklistItem({ courseId: '1', title: 'New item' }), (shown) => shown.length === 3, ['POST', 'checklist-items', { courseId: '1', title: 'New item' }], 'Checklist item created successfully'],
      [() => content.updateChecklistItem({ id: 31, courseId: '1', title: 'Renamed' }), (shown) => shown[0].title === 'Renamed', ['PUT', 'checklist-items?id=31', { courseId: '1', title: 'Renamed' }], 'Checklist item updated successfully'],
      [() => content.deleteChecklistItem(32), (shown) => shown.length === 1, ['DELETE', 'checklist-items?id=32', undefined], 'Checklist item deleted successfully']
    ];
    for (const [make, showsAtOnce, request, said] of checklistChanges) {
      store.dispatch(projectApi.util.resetApiState());
      const again = Object.entries(questions()).map(([name, question]) => [name, store.dispatch(question)]);
      await rest();
      const at = new Map(again.map(([name, { queryCacheKey }]) => [name, saved(queryCacheKey).requestId]));
      sent = [];
      let atOnce = false;
      const stop = store.subscribe(() => { if (!atOnce && items() && showsAtOnce(items())) atOnce = true; });
      await store.dispatch(make());
      stop();
      assert.ok(atOnce, `${request[1]}: shown at once`);
      assert.deepEqual(sent, [request]);
      assert.equal(message(), said);
      await rest();
      // The course's checklist and the project's, not the course list, its modules or another course's checklist
      assert.deepEqual(again.filter(([name, { queryCacheKey }]) => saved(queryCacheKey).requestId !== at.get(name)).map(([name]) => name).sort(), ['checklist', 'checklist of course 1']);
      for (const [, question] of again) question.unsubscribe();
    }
    refuse = { status: 400, body: { error: 'Course ID and title are required' } };
    await store.dispatch(content.createChecklistItem({ courseId: '1' }));
    assert.equal(message(), 'Course ID and title are required');
    refuse = null;
  });
});
