// Run with: node --test tests/unit/linkedFromElsewhere.test.mjs
// Links between two organizations, from before the checks. A route on req.db leaves the other organization's record out.
// Where that would take something away underneath it, or change a number of one's own, the route counts by the link.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { OWN_CONTEXT, SHIFT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const load = async (path) => (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;
const [deleteCurriculum, deleteClient, records, summary, ensureDefault] = await Promise.all(
  ['curriculums/delete', 'training-recipients/delete', 'training-records/index', 'training-records/summary', 'curriculums/ensureDefault'].map(load)
);
/** Asks with the two organizations, after `change` of their rows */
async function ask(route, method, change, { query, body } = {}) {
  const rows = twoOrganizations();
  change(rows);
  store = createSchemaDb(rows);
  return callRoute(route, method, { orgContext: OWN_CONTEXT, query, body });
}
const there = (model, id) => store.tables[model].find((row) => row.id === id);
const OTHERS = SHIFT + 1301; // another organization's project

test('a curriculum and a client stay while any project uses them, another organization\'s too', async () => {
  const alone = (rows) => { rows.project_curriculums = []; };
  const used = (rows) => { rows.project_curriculums = [{ id: 1, projectId: OTHERS, curriculumId: 1801 }]; };
  assert.equal((await ask(deleteCurriculum, 'DELETE', alone, { body: { id: 1801 } })).statusCode, 200);
  assert.equal(there('curriculums', 1801), undefined);
  const kept = await ask(deleteCurriculum, 'DELETE', used, { body: { id: 1801 } });
  assert.deepEqual([kept.statusCode, there('curriculums', 1801)?.id], [409, 1801]);

  const clientOf = (others) => (rows) => { for (const row of rows.projects) row.trainingRecipientId = row.id === OTHERS ? others : null; };
  assert.equal((await ask(deleteClient, 'DELETE', clientOf(null), { body: { id: 1101 } })).statusCode, 200);
  const client = await ask(deleteClient, 'DELETE', clientOf(1101), { body: { id: 1101 } });
  assert.deepEqual([client.statusCode, there('training_recipients', 1101).deletedAt ?? null], [400, null]);
});

test('a curriculum is deleted in one transaction with its links to courses and its support activities', async () => {
  const rows = twoOrganizations();
  rows.project_curriculums = [];
  store = createSchemaDb(rows);
  const transactions = stepsOfTransactions(store.db);
  assert.equal((await callRoute(deleteCurriculum, 'DELETE', { orgContext: OWN_CONTEXT, body: { id: 1801 } })).statusCode, 200);
  const deletes = transactions.map((steps) => steps.map(([what]) => what).filter((what) => what.includes('.delete')));
  assert.deepEqual(deletes, [['curriculum_courses.deleteMany', 'supportActivities.deleteMany', 'curriculums.delete']]);
});

test('the report has everybody who was at an own session, with their score, wherever they are enrolled', async () => {
  const elsewhere = (rows) => { for (const row of rows.project_participants) if (row.id < SHIFT) row.projectId = OTHERS; };
  const query = { assessments: '1761' };
  const [usual, moved] = [await ask(records, 'GET', () => {}, { query }), await ask(records, 'GET', elsewhere, { query })];
  assert.ok(usual.body.data.some((record) => record.score !== null));
  assert.deepEqual(moved.body, usual.body);
  const [totals, same] = [await ask(summary, 'GET', () => {}, { query }), await ask(summary, 'GET', elsewhere, { query })];
  assert.ok(totals.body.totals.totalRecords > 0 && totals.body.totals.averageScore !== null);
  assert.deepEqual(same.body, totals.body);
});

test('the default curriculum answers with the organization\'s own courses', async () => {
  const shared = (rows) => {
    Object.assign(rows.curriculums.find((row) => row.id === 1801), { isDefault: true, sub_organizationId: 1001 });
    rows.curriculum_courses = [{ id: 1, curriculumId: 1801, courseId: 1701 }, { id: 2, curriculumId: 1801, courseId: SHIFT + 1701 }];
  };
  const res = await ask(ensureDefault, 'POST', shared);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.ok(JSON.stringify(res.body).includes('Own course') && !JSON.stringify(res.body).includes('Foreign'));
});
