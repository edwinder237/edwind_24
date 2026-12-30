// Run with: node --test tests/unit/allowedRelationWrites.test.mjs
// The scoped helpers accept two writes through a relation. Each belongs to one route, which
// looks the other record up in the caller's organization first. A new use needs its own
// lookup, so it has to be added here on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALLOWED_RELATION_WRITES } from '../../src/lib/prisma/tenancy.js';
import { withoutComments } from './helpers/routeGuardCheck.mjs';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

// model.relation -> the file that may write it, and the lookup that must come before the write
const PLACES = {
  'projects.user': { file: 'pages/api/projects/reassign.js', operations: ['connect'], lookup: /prisma\.user\.findFirst\(\{\s*where: \{\s*id: newUserId,\s*sub_organizationId: \{\s*in: orgContext\.subOrganizationIds/ },
  'participants.role': { file: 'pages/api/participants/updateParticipant.js', operations: ['connect', 'disconnect'], lookup: /await requireParticipantRole\(/ }
};

// Where the server code writes this relation: `user: { connect: ... }`, `validFields.role = { connect: ... }`
function writesOf(source, relation) {
  return [...source.matchAll(new RegExp(`\\b${relation}\\s*[:=]\\s*\\{\\s*(connect|connectOrCreate|create|disconnect|set|update|upsert|delete)\\b`, 'g'))].map((match) => ({ at: match.index, operation: match[1] }));
}

const files = readdirSync(SRC, { recursive: true }).map((name) => name.replaceAll('\\', '/')).filter((name) => /^(pages\/api|lib)\/.*\.[cm]?js$/.test(name));
const sources = new Map(files.map((name) => [name, withoutComments(readFileSync(SRC + name, 'utf8'))]));

test('the accepted relation writes are the ones listed here', () => {
  const accepted = Object.entries(ALLOWED_RELATION_WRITES).flatMap(([model, relations]) => Object.entries(relations).map(([relation, operations]) => [`${model}.${relation}`, [...operations].sort()]));
  assert.deepEqual(Object.fromEntries(accepted), Object.fromEntries(Object.entries(PLACES).map(([name, { operations }]) => [name, [...operations].sort()])));
});

for (const [name, { file, operations, lookup }] of Object.entries(PLACES)) {
  const relation = name.split('.')[1];

  test(`${name} is written only in ${file}`, () => {
    assert.ok(files.length > 200, `server files read (${files.length})`);
    const writers = [...sources].filter(([path, source]) => path !== 'lib/prisma/tenancy.js' && writesOf(source, relation).length > 0).map(([path]) => path);
    assert.deepEqual(writers, [file]);
    assert.deepEqual([...new Set(writesOf(sources.get(file), relation).map((write) => write.operation))].sort(), [...operations].sort());
  });

  test(`${name}: the other record is looked up before it is linked`, () => {
    const source = sources.get(file);
    const found = source.search(lookup);
    const link = writesOf(source, relation).find((write) => write.operation === 'connect');
    assert.ok(found !== -1, 'the lookup is there');
    assert.ok(found < link.at, 'and it comes first');
  });
}

test('the search recognizes a relation write however it is laid out', () => {
  assert.equal(writesOf('data: { user: { connect: { id } } }', 'user').length, 1);
  assert.equal(writesOf('data.role = {\n  disconnect: true\n}', 'role').length, 1);
  assert.equal(writesOf('include: { user: { select: { id: true } } }', 'user').length, 0);
});
