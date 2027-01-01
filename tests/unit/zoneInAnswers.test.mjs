// Run with: node --test tests/unit/zoneInAnswers.test.mjs
// A project's days and hours are shown in its own time zone, so the answers that have them have the zone too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const load = async (path) => (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;
const [list, person] = [await load('projects/fetchProjects'), await load('participants/fetchSingle')];
const ask = async (route, query = {}) => {
  const res = await callRoute(route, 'GET', { query, orgContext: structuredClone(OWN_CONTEXT) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
};
const settings = () => store.tables.project_settings.find((one) => one.projectId === 1301);

test.beforeEach(() => {
  store = createSchemaDb(twoOrganizations());
  settings().timezone = 'Pacific/Auckland';
});

test('the list of projects', async () => {
  const { projects } = await ask(list);
  assert.equal(projects.find((one) => one.id === 1301).project_settings.timezone, 'Pacific/Auckland');
});

test('a participant\'s projects and sessions, also those of a group', async () => {
  const answer = await ask(person, { participantId: 'own-person' });
  assert.deepEqual(answer.projects.map((one) => [one.id, one.timezone]), [[1301, 'Pacific/Auckland']]);
  const own = store.tables.event_attendees.filter((one) => one.enrolleeId === 1401).map((one) => one.eventsId);
  const zones = Object.fromEntries(answer.events.map((one) => [one.id, one.timezone]));
  assert.ok(answer.events.some((one) => own.includes(one.id)) && answer.events.some((one) => !own.includes(one.id)), 'both kinds are in the answer');
  assert.deepEqual([...new Set(Object.values(zones))], ['Pacific/Auckland']);
  assert.ok(answer.events.every((one) => !('project' in one)), 'nothing else of the project');
});

test('a project without settings: no zone, and the page still opens', async () => {
  store.tables.project_settings = [];
  assert.equal((await ask(list)).projects.find((one) => one.id === 1301).project_settings, null);
  const answer = await ask(person, { participantId: 'own-person' });
  assert.deepEqual([...answer.projects, ...answer.events].map((one) => one.timezone).filter((zone) => zone !== null), []);
});
