// Run with: node --test tests/unit/scopedWrites.test.mjs
// Calls the scoped write helpers with an in-memory database: a write changes the caller's
// own record and nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { model } from '../helpers/stubDb.mjs';
import { ALLOWED_RELATION_WRITES, JSON_FIELDS, TENANCY_FIELDS, fieldWritingElsewhere } from '../../src/lib/prisma/tenancy.js';

const A = { subOrganizationIds: [1, 2] };
const OPERATIONS = ['connect', 'connectOrCreate', 'set', 'create', 'createMany', 'upsert', 'update', 'updateMany', 'delete', 'deleteMany', 'disconnect'];

let db;
let log;
function reset() {
  log = [];
  db = Object.fromEntries(Object.entries(TENANCY_FIELDS).map(([name, field]) => [name, model([{ id: 10, [field]: 1 }, { id: 20, [field]: 3 }], { log })]));
}
reset();
globalThis.prisma = new Proxy({}, { get: (_, name) => db[name] });
const { scopedCreate, scopedUpdate, scopedUpdateMany } = await import('../../src/lib/prisma/scopedQueries.js');

const wrote = () => log.filter(({ op }) => ['create', 'update', 'updateMany'].includes(op));
// Bad request, not allowed, or not found: an answer, never a database error
const refused = (error) => [400, 403, 404].includes(error.statusCode);

// The three ways to write, each with the same data
const writers = {
  create: (name, data) => scopedCreate(A, name, data),
  update: (name, data) => scopedUpdate(A, name, { where: { id: 10 }, data }),
  updateSeparateArguments: (name, data) => scopedUpdate(A, name, { id: 10 }, data),
  updateMany: (name, data) => scopedUpdateMany(A, name, {}, data)
};

// Every model on the list with all its fields, read from the schema
const schema = readFileSync(fileURLToPath(new URL('../../prisma/schema.prisma', import.meta.url)), 'utf8');
const blocks = new Map([...schema.matchAll(/^model (\w+)\s*\{\n([\s\S]*?)^\}/gm)].map((m) => [m[1][0].toLowerCase() + m[1].slice(1), m[2]]));
const fieldsOf = (name) => [...blocks.get(name).matchAll(/^\s+(\w+)\s+(\w+)(\[\])?\??/gm)].map((m) => ({ name: m[1], type: m[2] }));
const modelTypes = new Set([...schema.matchAll(/^model (\w+)/gm)].map((m) => m[1]));

test('a record cannot be moved to another organization by its plain field', async () => {
  for (const [name, field] of Object.entries(TENANCY_FIELDS)) {
    for (const [way, write] of Object.entries(writers)) {
      for (const value of [3, { set: 3 }, { increment: 2 }, '3']) {
        reset();
        await assert.rejects(write(name, { [field]: value }), refused, `${name}.${field} = ${JSON.stringify(value)} by ${way}`);
        assert.deepEqual(wrote(), [], `${name}: nothing written by ${way}`);
      }
    }
  }
});

test('no write reaches another record through a relation, on any listed model', async () => {
  let relations = 0;
  for (const name of Object.keys(TENANCY_FIELDS)) {
    for (const relation of fieldsOf(name).filter((field) => modelTypes.has(field.type))) {
      relations += 1;
      for (const operation of OPERATIONS) {
        if (ALLOWED_RELATION_WRITES[name]?.[relation.name]?.includes(operation)) continue;
        for (const [way, write] of Object.entries(writers)) {
          reset();
          await assert.rejects(write(name, { title: 'x', [relation.name]: { [operation]: { id: 20 } } }), refused, `${name}.${relation.name} ${operation} by ${way}`);
          assert.deepEqual(wrote(), []);
        }
      }
    }
  }
  assert.ok(relations > 60, `relations read from the schema (${relations})`);
});

test('the organization relation is refused on every model that has one', () => {
  const withRelation = Object.keys(TENANCY_FIELDS).filter((name) => fieldsOf(name).some((field) => field.type === 'sub_organizations'));
  assert.ok(withRelation.length >= 10);
  for (const name of withRelation) {
    for (const { name: relation } of fieldsOf(name).filter((field) => field.type === 'sub_organizations')) {
      assert.equal(fieldWritingElsewhere(name, { [relation]: { connect: { id: 1 } } }), relation);
      assert.equal(ALLOWED_RELATION_WRITES[name]?.[relation], undefined);
    }
  }
});

test('the two relation writes routes need are accepted, in exactly that form', async () => {
  reset();
  await scopedUpdate(A, 'projects', { where: { id: 10 }, data: { user: { connect: { id: 'u-1' } } } });
  await scopedUpdate(A, 'participants', { where: { id: 10 }, data: { role: { connect: { id: 61 } } } });
  await scopedUpdate(A, 'participants', { where: { id: 10 }, data: { role: { disconnect: true } } });
  assert.equal(wrote().length, 3);
  for (const role of [
    { connect: { id: 61 }, create: { title: 'x' } },
    { connect: { id: 61, sub_organizationId: 3 } },
    { connect: { id: { in: [61] } } },
    { connect: [{ id: 61 }] },
    { connect: null },
    { disconnect: { id: 61 } },
    { create: { title: 'x' } },
    {}
  ]) {
    assert.equal(fieldWritingElsewhere('participants', { role }), 'role', JSON.stringify(role));
  }
  assert.equal(fieldWritingElsewhere('projects', { user: { disconnect: true } }), 'user');
});

test('records to make together with a new one come apart from its data, and change nothing that was checked', async () => {
  reset();
  const together = { curriculum_courses: { create: [{ courseId: 7 }] } };
  await assert.rejects(scopedCreate(A, 'curriculums', { title: 'C', ...together }), refused, 'in the data they are refused');
  await scopedCreate(A, 'curriculums', { title: 'C', sub_organizationId: 2 }, { madeTogether: { ...together, sub_organizationId: 3 } });
  const [{ args }, ...more] = wrote();
  assert.deepEqual([args.data, more.length], [{ title: 'C', sub_organizationId: 2, ...together }, 0]);
  // Only what a route puts together itself, from records it read as the caller's own
  const routes = readdirSync(new URL('../../src/', import.meta.url), { recursive: true }).filter((file) => file.endsWith('.js') && !file.endsWith('scopedQueries.js'));
  const sourceOf = (file) => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');
  const NEW_PROJECT = 'pages/api/projects/db-create-project.js';
  const given = routes.filter((file) => file !== NEW_PROJECT).flatMap((file) => sourceOf(file).match(/\bmadeTogether\b[^()]*\(?/g) ?? []);
  assert.deepEqual([...new Set(given)], ['madeTogether: contentOfCurriculum(']);
  // A new project: its settings, and links to a curriculum and an instructor that were looked up (projectFields.test.mjs)
  const project = sourceOf(NEW_PROJECT);
  assert.equal(project.match(/\bmadeTogether\b/g).length, 1);
  assert.doesNotMatch(project, /\.\.\.(newProject|req\.body)\b|(curriculumId|instructorId): newProject\b/);
});

test('plain values, dates, lists and JSON fields are written as before', async () => {
  reset();
  const data = { title: 'x', summary: null, startDate: new Date(), published: true, tags: { create: 'a tag called create' }, location: [{ connect: 1 }], language: undefined };
  await scopedCreate(A, 'projects', { ...data });
  await scopedUpdate(A, 'projects', { where: { id: 10 }, data });
  await scopedUpdate(A, 'instructors', { where: { id: 10 }, data: { expertise: ['a', 'b'] } });
  assert.equal(wrote().length, 3);
  assert.equal(fieldWritingElsewhere('instructors', { expertise: [{ connect: { id: 1 } }] }), 'expertise');
});

test('a write without data is refused', async () => {
  for (const data of [undefined, null, [], 'x']) {
    for (const [way, write] of Object.entries(writers)) {
      reset();
      await assert.rejects(write('projects', data), refused, `${JSON.stringify(data)} by ${way}`);
      assert.deepEqual(wrote(), []);
    }
  }
});

test('the JSON fields listed are exactly those of the schema', () => {
  for (const name of Object.keys(TENANCY_FIELDS)) {
    const inSchema = fieldsOf(name).filter((field) => field.type === 'Json').map((field) => field.name);
    assert.deepEqual([...(JSON_FIELDS[name] || [])].sort(), inSchema.sort(), name);
  }
});
