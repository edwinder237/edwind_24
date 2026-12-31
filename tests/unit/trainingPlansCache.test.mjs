// Run with: node --test tests/unit/trainingPlansCache.test.mjs
// A curriculum's training plans in the shared cache (store/api/trainingPlansApi.js), on the real store.
// The curriculum page asks for its plan when it opens, as with its own request before, and saves it with
// the same requests, messages and answers as the old store's actions. A saved plan refreshes that
// curriculum's plans and every project's answers: a project shows the plans of its curriculums.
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
  const id = Number(body?.projectId ?? url.searchParams.get('projectId'));
  sent.push([method, `${url.pathname.replace('/api/', '')}${url.search}`, body]);
  if (refuse && method !== 'GET') return Response.json(refuse.body, { status: refuse.status });
  const answer = {
    fetch: () => ({ success: true, data: [{ id: 5, curriculumId: Number(url.searchParams.get('curriculumId')), days: [] }] }),
    create: () => ({ success: true, data: { id: 6, ...body } }),
    update: () => ({ success: true, data: { ...body } }),
    fetchProjectSettings: () => ({ success: true, data: { project: { id }, settings: {} } }),
    fetchProjectAgenda: () => ({ success: true, data: { projectInfo: { id }, groups: [], events: [], instructors: [] } })
  }[name]?.() ?? { success: true, data: {} };
  return Response.json(answer);
};
const rest = async () => { for (let i = 0; i < 12; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('a curriculum\'s training plans', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const plans = await load('store/api/trainingPlansApi.js');
  const { currentProjectSet } = await load('store/entities/settingsSlice.js');
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  globalThis.window = globalThis;
  const message = () => store.getState().snackbar.message;
  const saved = (key) => store.getState().projectApi.queries[key];

  await t.test('the page asks for its plan as its own request did, each time it opens', async () => {
    sent = [];
    for (let i = 0; i < 2; i += 1) {
      assert.deepEqual(await store.dispatch(plans.askTrainingPlans('8')), { success: true, data: [{ id: 5, curriculumId: 8, days: [] }] });
    }
    assert.deepEqual(sent, [['GET', 'training-plans/fetch?curriculumId=8', undefined], ['GET', 'training-plans/fetch?curriculumId=8', undefined]]);
  });

  await t.test('saving: the same requests, messages and answers; what shows the plans is asked again', async () => {
    const plan = { curriculumId: 8, title: 'Made-up plan', totalDays: 1, days: [] };
    for (const [make, request, said, answer] of [
      [() => plans.createTrainingPlan(plan), ['POST', 'training-plans/create', plan], 'Training plan created successfully', { id: 6, ...plan }],
      [() => plans.updateTrainingPlan({ ...plan, id: 6 }), ['PUT', 'training-plans/update', { ...plan, id: 6 }], 'Training plan updated successfully', { ...plan, id: 6 }]
    ]) {
      store.dispatch(projectApi.util.resetApiState());
      store.dispatch(currentProjectSet(7));
      const open = Object.entries({
        'plans of curriculum 8': plans.trainingPlansApi.endpoints.getCurriculumTrainingPlans.initiate(8),
        'plans of curriculum 9': plans.trainingPlansApi.endpoints.getCurriculumTrainingPlans.initiate(9),
        'project settings': projectApi.endpoints.getProjectSettings.initiate(7),
        'project agenda': projectApi.endpoints.getProjectAgenda.initiate(7)
      }).map(([name, question]) => [name, store.dispatch(question)]);
      await rest();
      const at = new Map(open.map(([name, { queryCacheKey }]) => [name, saved(queryCacheKey).requestId]));
      sent = [];
      assert.deepEqual(await store.dispatch(make()), answer);
      assert.deepEqual(sent[0], request);
      assert.equal(message(), said);
      await rest();
      assert.deepEqual(open.filter(([name, { queryCacheKey }]) => saved(queryCacheKey).requestId !== at.get(name)).map(([name]) => name),
        ['plans of curriculum 8', 'project settings', 'project agenda']);
      for (const [, question] of open) question.unsubscribe();
    }
  });

  await t.test('refused: the reason, and the page is told it isn\'t saved', async () => {
    refuse = { status: 400, body: { success: false, message: 'Curriculum ID is required' } };
    await assert.rejects(store.dispatch(plans.createTrainingPlan({})));
    assert.equal(message(), 'Curriculum ID is required');
    refuse = { status: 500, body: {} };
    await assert.rejects(store.dispatch(plans.updateTrainingPlan({ id: 6 })));
    assert.equal(message(), 'Failed to update training plan');
    refuse = null;
  });
});
