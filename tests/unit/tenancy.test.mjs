// Run with: node --test tests/unit/tenancy.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Prisma } from '@prisma/client';
import {
  OTHER_OWNERS,
  OWNED_ALSO_THROUGH,
  OWNED_THROUGH,
  TENANCY_FIELDS,
  isScopedModel,
  tenancyFieldOf,
  readSubOrganizationIds,
  scopeWhere,
  ownsRecord,
  ownContent,
  ownOrNull,
  toRecordId,
  projectWhere,
  eventWhere,
  groupWhere,
  enrolleeWhere,
  assessmentWhere,
  scoreWhere
} from '../../src/lib/prisma/tenancy.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(`${ROOT}${path}`, 'utf8');

// The models of the schema with the names and types of their plain fields.
function schemaModels() {
  const models = {};
  for (const block of read('prisma/schema.prisma').matchAll(/^model (\w+) \{\n([\s\S]*?)\n\}/gm)) {
    const fields = {};
    for (const line of block[2].split('\n')) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && /^[A-Za-z_]\w*$/.test(parts[0]) && !parts[0].startsWith('@@')) {
        fields[parts[0]] = parts[1];
      }
    }
    models[block[1]] = fields;
  }
  return models;
}

// Prisma's accessor name for a model: the model name with a lower-case first letter.
const accessor = (model) => model.charAt(0).toLowerCase() + model.slice(1);

test('every model that carries a sub-organization field is listed, with the right field', () => {
  const carrying = {};
  for (const [model, fields] of Object.entries(schemaModels())) {
    for (const name of ['sub_organizationId', 'sub_organization']) {
      if (fields[name] && /^Int\??$/.test(fields[name])) {
        carrying[accessor(model)] = name;
      }
    }
  }

  assert.ok(Object.keys(carrying).length >= 13, `the schema was read (${Object.keys(carrying).length} models)`);
  assert.deepEqual({ ...TENANCY_FIELDS }, carrying);
  assert.equal(TENANCY_FIELDS.participants, 'sub_organization', 'participants name the field differently');
  assert.ok(Object.isFrozen(TENANCY_FIELDS));
});

test('every model says whose its records are: by a field, through a parent, or why it is neither', () => {
  const models = new Map(Prisma.dmmf.datamodel.models.map(({ name, fields }) => [accessor(name), fields]));
  const byField = Object.keys(TENANCY_FIELDS).filter((model) => !(model in OTHER_OWNERS));
  const said = [...byField, ...Object.keys(OWNED_THROUGH), ...Object.keys(OTHER_OWNERS)];
  assert.deepEqual([...models.keys()].filter((model) => !said.includes(model)), [], 'New models: say in src/lib/prisma/tenancy.js whose their records are (OWNED_THROUGH), or why that can\'t be said (OTHER_OWNERS)');
  assert.deepEqual(said.filter((model, place) => !models.has(model) || said.indexOf(model) !== place), [], 'not in the schema, or named twice');

  for (const [model, parent] of [...Object.entries(OWNED_THROUGH), ...Object.entries(OWNED_ALSO_THROUGH)]) {
    const link = models.get(model).find(({ name }) => name === parent);
    assert.ok(link?.isRequired && link.relationFromFields.length === 1, `${model}.${parent} is a link that is always there`);
    // And it leads, step by step, to a model with a sub-organization of its own
    let at = accessor(link.type);
    for (let step = 0; step < 5 && !byField.includes(at); step += 1) at = accessor(models.get(at).find(({ name }) => name === OWNED_THROUGH[at]).type);
    assert.ok(byField.includes(at), `${model} leads to ${at}`);
  }
});

test('a model without a sub-organization field cannot be scoped: it is refused, not waved through', () => {
  for (const model of ['events', 'groups', 'project_participants', 'event_attendees', 'parking_lot_items', 'project_settings', 'organizations']) {
    assert.equal(isScopedModel(model), false, model);
    assert.throws(() => tenancyFieldOf(model), /Cannot scope/, model);
    assert.throws(() => scopeWhere(model, [1], { id: 5 }), /Cannot scope/, model);
  }

  // Names that are not models at all, including ones every object answers to.
  for (const model of ['', 'constructor', '__proto__', 'toString', 'hasOwnProperty', undefined, null, 7, {}, ['projects']]) {
    assert.equal(isScopedModel(model), false, String(model));
    assert.throws(() => tenancyFieldOf(model), /Cannot scope/);
  }

  assert.equal(tenancyFieldOf('projects'), 'sub_organizationId');
  assert.equal(tenancyFieldOf('participants'), 'sub_organization');
});

test('the caller\'s sub-organizations are read only from a well-formed list', () => {
  assert.deepEqual(readSubOrganizationIds({ subOrganizationIds: [3, 4] }), [3, 4]);
  assert.deepEqual(readSubOrganizationIds({ subOrganizationIds: [] }), [], 'an empty list reaches nothing, but is a list');

  for (const context of [undefined, null, {}, { subOrganizationIds: null }, { subOrganizationIds: '3,4' }, { subOrganizationIds: { in: [3] } },
    { subOrganizationIds: [3, '4'] }, { subOrganizationIds: [0] }, { subOrganizationIds: [-1] }, { subOrganizationIds: [1.5] }, { subOrganizationIds: [NaN] },
    { subOrganizationIds: [undefined] }]) {
    assert.equal(readSubOrganizationIds(context), null, JSON.stringify(context));
  }
});

test('the filter is always added, and the caller\'s own clause cannot widen it', () => {
  assert.deepEqual(scopeWhere('projects', [3, 4], { id: 9 }), { id: 9, sub_organizationId: { in: [3, 4] } });
  assert.deepEqual(scopeWhere('participants', [3], { email: 'a@example.com' }), { email: 'a@example.com', sub_organization: { in: [3] } });
  assert.deepEqual(scopeWhere('courses', [3]), { sub_organizationId: { in: [3] } });

  // A clause that names the field itself keeps what it chose, and the filter holds as well: someone else's value finds nothing
  const own = { sub_organizationId: { in: [3, 4] } };
  assert.deepEqual(scopeWhere('projects', [3, 4], { id: 9, sub_organizationId: 4 }), { id: 9, sub_organizationId: 4, AND: [own] });
  assert.deepEqual(scopeWhere('projects', [3, 4], { sub_organizationId: { in: [77, 78] } }), { sub_organizationId: { in: [77, 78] }, AND: [own] });
  assert.deepEqual(scopeWhere('projects', [3, 4], { sub_organizationId: undefined }), { sub_organizationId: undefined, AND: [own] }, 'undefined is no condition to the client');
  assert.deepEqual(scopeWhere('participants', [3], { sub_organization: { not: 3 } }), { sub_organization: { not: 3 }, AND: [{ sub_organization: { in: [3] } }] });
  assert.deepEqual(scopeWhere('projects', [3, 4], { sub_organizationId: null }), { sub_organizationId: null, AND: [own] }, 'null is not "all of them"');
  // What the clause has in AND stays, as one condition or as a list
  assert.deepEqual(scopeWhere('projects', [3, 4], { sub_organizationId: 4, AND: { id: 9 } }).AND, [{ id: 9 }, own]);
  assert.deepEqual(scopeWhere('projects', [3, 4], { sub_organizationId: 4, AND: [{ id: 9 }, { title: 'x' }] }).AND, [{ id: 9 }, { title: 'x' }, own]);

  // An OR in the clause stays inside the filter: both conditions must hold.
  assert.deepEqual(scopeWhere('projects', [3], { OR: [{ id: 1 }, { sub_organizationId: 77 }] }), {
    OR: [{ id: 1 }, { sub_organizationId: 77 }],
    sub_organizationId: { in: [3] }
  });

  // With nothing reachable the filter matches nothing.
  assert.deepEqual(scopeWhere('projects', [], { id: 9 }), { id: 9, sub_organizationId: { in: [] } });
});

test('a record is the caller\'s only when its sub-organization is one of theirs', () => {
  assert.equal(ownsRecord(3, [3, 4]), true);
  assert.equal(ownsRecord(4, [3, 4]), true);

  for (const owner of [5, 0, -3, undefined, null, '3', 3.5, NaN, [3], { in: [3] }, true]) {
    assert.equal(ownsRecord(owner, [3, 4]), false, `not the caller's: ${JSON.stringify(owner)}`);
  }
  assert.equal(ownsRecord(3, []), false);
  assert.equal(ownsRecord(3, undefined), false);
  assert.equal(ownsRecord(3, '3,4'), false);
});

test('a linked record is shown only when it is the caller\'s, and without its owner number', () => {
  assert.deepEqual(ownOrNull({ id: 1, title: 'T', sub_organizationId: 3 }, [3, 4]), { id: 1, title: 'T' });
  assert.equal(ownOrNull({ id: 1, title: 'T', sub_organizationId: 5 }, [3, 4]), null);
  assert.equal(ownOrNull({ id: 1, title: 'T' }, [3, 4]), null, 'the query did not ask for the owner');
  for (const none of [null, undefined]) assert.equal(ownOrNull(none, [3, 4]), null);
  assert.deepEqual(ownContent([3, 4]), { sub_organizationId: { in: [3, 4] } });
});

test('an id from a request is a positive whole number, as a number or as plain digits', () => {
  assert.equal(toRecordId(12), 12);
  assert.equal(toRecordId('12'), 12);
  assert.equal(toRecordId('9007199254740991'), 9007199254740991);

  for (const value of [0, -1, 1.5, NaN, Infinity, '0', '-1', '1.5', '12abc', ' 12', '12 ', '1e3', '0x10', '', '９', '9007199254740993', '12345678901234567',
    null, undefined, true, [12], { id: 12 }, { toString: () => '12' }]) {
    assert.equal(toRecordId(value), null, `not an id: ${JSON.stringify(value)}`);
  }
});

test('the filters for a project and its children go through the project\'s sub-organization', () => {
  assert.deepEqual(projectWhere(9, [3, 4]), { id: 9, sub_organizationId: { in: [3, 4] } });
  assert.deepEqual(eventWhere(21, [3]), { id: 21, project: { sub_organizationId: { in: [3] } } });
  assert.deepEqual(groupWhere(31, [3]), { id: 31, project: { sub_organizationId: { in: [3] } } });
  assert.deepEqual(enrolleeWhere(41, [3]), { id: 41, project: { sub_organizationId: { in: [3] } } });
  assert.deepEqual(enrolleeWhere(41, [3], 9), { id: 41, projectId: 9, project: { sub_organizationId: { in: [3] } } });

  // The relations these filters name exist in the schema, on a model that carries the field.
  const models = schemaModels();
  for (const child of ['events', 'groups', 'project_participants']) {
    assert.equal(models[child].project, 'projects', `${child}.project is the project`);
    assert.equal(models[child].projectId, 'Int', `${child}.projectId is the project's id`);
  }
  assert.equal(models.projects.sub_organizationId, 'Int');
});

test('an assessment is reached through its course, a recorded score through both of its ends', () => {
  assert.deepEqual(assessmentWhere(51, [3, 4]), { id: 51, course: { sub_organizationId: { in: [3, 4] } } });
  assert.deepEqual(scoreWhere(61, [3]), {
    id: 61,
    participant: { project: { sub_organizationId: { in: [3] } } },
    courseAssessment: { course: { sub_organizationId: { in: [3] } } }
  });
});
