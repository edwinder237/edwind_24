// Run with: node --test tests/unit/courseObjectivesRefresh.test.mjs
// A course's and a module's objectives in the shared cache (store/api/courseObjectivesApi.js), on the real
// store. Course 1's and course 2's objectives, module 11's and module 12's, the course list and course 1's
// modules are on the screen. Each change shows at once, sends the same request with the same message as
// before, and asks again only for the objectives it changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

let sent = [];
let refuse = null;
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.split('/').pop();
  const method = request.method ?? 'GET';
  const body = method === 'GET' ? undefined : await request.clone().json().catch(() => undefined);
  if (method !== 'GET') sent.push([method, `${name}${url.search}`, body]);
  if (refuse) return Response.json(refuse.body, { status: refuse.status });
  const of = Number(url.searchParams.get('courseId') ?? url.searchParams.get('moduleId'));
  const answer = {
    fetchCourses: () => [{ id: 1, title: 'Course 1' }],
    getModulesWithActivities: () => ({ modules: [{ id: 11, activities: [] }, { id: 12, activities: [] }] }),
    'course-objectives': () => (method === 'GET' ? { success: true, objectives: [{ id: of * 10 + 1, objective: 'Made-up A' }, { id: of * 10 + 2, objective: 'Made-up B' }] }
      : method === 'DELETE' ? { success: true } : { success: true, objective: { id: body.id ?? 13, objective: body.objective } }),
    'module-objectives': () => (method === 'GET' ? { success: true, objectives: [{ id: of * 10 + 1, objective: 'Made-up A' }, { id: of * 10 + 2, objective: 'Made-up B' }] }
      : method === 'DELETE' ? { success: true } : { success: true, objective: { id: body.id ?? 113, objective: body.objective } })
  }[name]?.() ?? {};
  return Response.json(answer);
};
const rest = async () => { for (let i = 0; i < 12; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('a change to objectives refreshes those objectives only', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const { courseApi } = await load('store/api/courseApi.js');
  const { courseContentApi } = await load('store/api/courseContentApi.js');
  const objectives = await load('store/api/courseObjectivesApi.js');
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  globalThis.window = globalThis;
  const api = { ...courseApi.endpoints, ...courseContentApi.endpoints, ...objectives.courseObjectivesApi.endpoints };
  const message = () => store.getState().snackbar.message;
  const saved = (key) => store.getState().projectApi.queries[key];

  // [the change, where it shows, what it shows at once, the request, the message, what is asked for again]
  const changes = {
    'course objective added': [() => objectives.addCourseObjective(1, 'New one'), ['getCourseObjectives', 1], (o) => o.length === 3,
      ['POST', 'course-objectives', { courseId: 1, objective: 'New one' }], 'Course objective added successfully', ['objectives of course 1']],
    'course objective edited': [() => objectives.updateCourseObjective(12, 'Renamed', 'Made-up Person'), ['getCourseObjectives', 1], (o) => o[1].objective === 'Renamed',
      ['PUT', 'course-objectives', { id: 12, objective: 'Renamed', updatedBy: 'Made-up Person' }], 'Course objective updated successfully', ['objectives of course 1']],
    'course objective deleted': [() => objectives.deleteCourseObjective(11), ['getCourseObjectives', 1], (o) => o.length === 1,
      ['DELETE', 'course-objectives?id=11', undefined], 'Course objective deleted successfully', ['objectives of course 1']],
    'module objective added': [() => objectives.addModuleObjective(11, 'New one'), ['getModuleObjectives', 11], (o) => o.length === 3,
      ['POST', 'module-objectives', { moduleId: 11, objective: 'New one' }], 'Module objective added successfully', ['objectives of module 11']],
    'module objective edited': [() => objectives.updateModuleObjective(11, 112, 'Renamed'), ['getModuleObjectives', 11], (o) => o[1].objective === 'Renamed',
      ['PUT', 'module-objectives', { id: 112, objective: 'Renamed' }], 'Module objective updated successfully', ['objectives of module 11']],
    'module objective deleted': [() => objectives.deleteModuleObjective(11, 111), ['getModuleObjectives', 11], (o) => o.length === 1,
      ['DELETE', 'module-objectives?id=111', undefined], 'Module objective deleted successfully', ['objectives of module 11']]
  };

  for (const [change, [make, [endpoint, of], showsAtOnce, request, said, again]] of Object.entries(changes)) {
    store.dispatch(projectApi.util.resetApiState());
    const open = Object.entries({
      courses: api.getCourses.initiate(), 'modules of course 1': api.getCourseModules.initiate(1),
      'objectives of course 1': api.getCourseObjectives.initiate(1), 'objectives of course 2': api.getCourseObjectives.initiate(2),
      'objectives of module 11': api.getModuleObjectives.initiate(11), 'objectives of module 12': api.getModuleObjectives.initiate(12)
    }).map(([name, question]) => [name, store.dispatch(question)]);
    await rest();
    const at = new Map(open.map(([name, { queryCacheKey }]) => [name, saved(queryCacheKey).requestId]));
    sent = [];
    let atOnce = false;
    const shown = () => api[endpoint].select(of)(store.getState()).data;
    const stop = store.subscribe(() => { if (!atOnce && showsAtOnce(shown())) atOnce = true; });
    await store.dispatch(make());
    stop();
    assert.ok(atOnce, `${change}: shown at once`);
    assert.deepEqual(sent, [request], `${change}: what is sent`);
    assert.equal(message(), said, `${change}: message`);
    await rest();
    assert.deepEqual(open.filter(([name, { queryCacheKey }]) => saved(queryCacheKey).requestId !== at.get(name)).map(([name]) => name), again, `${change}: asked for again`);
    for (const [, question] of open) question.unsubscribe();
  }

  await t.test('refused: the route\'s reason, or the same message as before', async () => {
    refuse = { status: 400, body: { error: 'Invalid courseId: must be a number' } };
    await store.dispatch(objectives.addCourseObjective(1, 'x'));
    assert.equal(message(), 'Invalid courseId: must be a number');
    refuse = { status: 500, body: {} };
    for (const [make, said] of [[() => objectives.updateCourseObjective(1, 'x'), 'Failed to update course objective'], [() => objectives.deleteCourseObjective(1), 'Failed to delete course objective'],
      [() => objectives.addModuleObjective(1, 'x'), 'Failed to add module objective'], [() => objectives.updateModuleObjective(1, 2, 'x'), 'Failed to update module objective'],
      [() => objectives.deleteModuleObjective(1, 2), 'Failed to delete module objective']]) {
      await store.dispatch(make());
      assert.equal(message(), said);
    }
    refuse = null;
  });
});
