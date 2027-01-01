// Run with: node --test tests/unit/undeclaredReads.test.mjs
// A route says in `accepts` what it reads from a request (src/lib/api/accepts.js). The methods that don't yet
// are listed in undeclaredReads.baseline.json, and that list may only get shorter: a new route without it
// fails, and so does a listed one that says it now. Then take it off the list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findUndeclaredReads, undeclaredReads } from '../helpers/undeclaredReads.mjs';

const root = new URL('../../', import.meta.url);
const RULE = 'A route says what it reads: createHandler({ accepts: { POST: { body: { title: text(\'The title\', { max: 200 }) } } }, POST: … }). '
  + 'It then gets only that, in the right form. The kinds of fields, and how to write it, are in src/lib/api/accepts.js.';
const baseline = JSON.parse(readFileSync(new URL('./undeclaredReads.baseline.json', import.meta.url), 'utf8'));

test('a method that reads a request says what it accepts, or is on the list of those that don\'t yet', async () => {
  const found = await findUndeclaredReads(root);
  const each = (list) => Object.entries(list).flatMap(([file, methods]) => methods.split(' ').map((method) => `${method} ${file}`));
  const [now, listed] = [each(found), each(baseline)];
  assert.deepEqual(now.filter((one) => !listed.includes(one)), [], `${RULE} These read a request and don't say what:`);
  assert.deepEqual(listed.filter((one) => !now.includes(one)), [], 'These say it now, or are gone: take them off tests/unit/undeclaredReads.baseline.json.');
});

const COUNTED = {
  'createHandler({ POST: async (req, res) => { const { a } = req.body; } })': ['POST'],
  'createHandler({ GET: (req) => req.query?.a, DELETE: (req) => req.query.id })': ['GET', 'DELETE'],
  'createHandler({ GET: async ({ query }, res) => query.a })': ['GET'],
  'createHandler({ async PUT(req) { const { query: { id }, body } = req; } })': ['PUT'],
  'async function save(req) { return req.body; } createHandler({ PUT: save })': ['PUT'],
  'const save = async (request) => request.body; createHandler({ PUT: save, GET: () => 1 })': ['PUT'],
  'const read = (req) => req.body.a; function put(req) { return read(req); } createHandler({ PUT: async (req) => put(req), GET: (req) => req.db })': ['PUT'],
  'createHandler({ POST: limited(async (req) => req.body.a) })': ['POST'],
  'createHandler({ accepts: { PUT: { body: {} } }, PUT: (req) => req.body.a, DELETE: (req) => req.body.b })': ['DELETE'],
};
const LEFT_ALONE = [
  'createHandler({ GET: async (req, res) => res.json(await req.db.rooms.findMany({})) })',
  'createHandler({ accepts: { PUT: { body: {} } }, PUT: (req) => req.body.a })',
  'createHandler({ GET: async () => { const answer = await fetch("x"); return answer.body; } })',
  'const unused = (req) => req.body.a; createHandler({ GET: (req) => req.orgContext })',
  '// createHandler({ GET: (req) => req.query.a })',
];

test('the finder sees a read however it is written, and nothing else', () => {
  for (const [code, methods] of Object.entries(COUNTED)) assert.deepEqual(undeclaredReads(code), methods, code);
  for (const code of LEFT_ALONE) assert.deepEqual(undeclaredReads(code), [], code);
  assert.throws(() => undeclaredReads('createHandler({'), /can't be read/, 'a file that can not be read is not a clean one');
});
