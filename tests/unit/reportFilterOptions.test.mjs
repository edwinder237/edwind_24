// Run with: node --test tests/unit/reportFilterOptions.test.mjs
// The training report's filter choices (issue #209). Its people filter shows a person's name and, under it,
// the department: that is all the answer holds of a person, read from the database with nothing else.
// Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const { default: route, PERSON_SHOWN } = await import('../../src/pages/api/training-records/filter-options.js');

async function options() {
  const data = twoOrganizations();
  for (const person of data.participants) person.derpartement = `Made-up department ${person.id}`;
  store = createSchemaDb(data);
  const res = await callRoute(route, 'GET', { orgContext: structuredClone(OWN_CONTEXT) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body).slice(0, 300));
  return { data, answer: res.body.data };
}

test('a person in the filter: the name and the department, nothing else', async () => {
  const { data, answer } = await options();
  assert.ok(answer.participants.length > 0);
  for (const person of answer.participants) assert.deepEqual(Object.keys(person), ['id', 'firstName', 'lastName', 'department']);
  const own = data.participants.find(({ id }) => id === answer.participants[0].id);
  assert.deepEqual(answer.participants[0], { id: own.id, firstName: own.firstName, lastName: own.lastName, department: own.derpartement });
  assert.deepEqual(PERSON_SHOWN, { id: true, firstName: true, lastName: true, derpartement: true });
});

test('no contact details, role or company of a person leave the server', async () => {
  const { answer } = await options();
  const people = JSON.stringify(answer.participants);
  for (const word of ['@', 'Own role', 'Own recipient', 'phone']) assert.ok(!people.includes(word), word);
});

test('the other filter lists are as before', async () => {
  const { answer } = await options();
  assert.deepEqual(Object.keys(answer), ['courses', 'participants', 'instructors', 'trainingRecipients', 'topics', 'projects', 'assessments', 'statusOptions', 'companies']);
  assert.ok(answer.companies.includes('Own recipient'));
});
