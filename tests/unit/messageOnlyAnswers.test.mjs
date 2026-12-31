// Run with: node --test tests/unit/messageOnlyAnswers.test.mjs
// A route says no with `error`: the one shape of src/lib/api/errorShape.js. The routes that still
// answer with `message` alone are listed in messageOnlyAnswers.baseline.json with how many such
// answers they have, and that list may only get shorter: a new place, or more places in a listed
// file, fails. When you change some, lower or remove the file's entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { findMessageOnlyAnswers, messageOnlyLines } from '../helpers/messageOnlyAnswers.mjs';

const root = new URL('../../', import.meta.url);
const baseline = JSON.parse(readFileSync(new URL('./messageOnlyAnswers.baseline.json', import.meta.url), 'utf8'));

test('no new answer says no with a message alone', async () => {
  const found = await findMessageOnlyAnswers(root);
  const added = Object.entries(found)
    .filter(([file, count]) => count > (baseline[file] ?? 0))
    .map(([file, count]) => `${file}: ${count} (listed: ${baseline[file] ?? 0})`);
  assert.deepEqual(added, [], 'answer with { error }, or throw one of the classes of src/lib/errors');
});

test('the list names files that are there, and nothing in the shared code', () => {
  assert.deepEqual(Object.keys(baseline).filter((file) => !existsSync(new URL(encodeURI(file), root))), []);
  assert.deepEqual(Object.keys(baseline).filter((file) => !file.startsWith('src/pages/api/')), []);
});

const COUNTED = [
  "res.status(400).json({ message: 'No' });",
  "() => { return res.status(404).json({ success: false, message: 'No' }); };",
  'res.status(404).json({ success: false, message });',
  "res\n  .status(500)\n  .json({\n    message: 'No',\n  });",
  "res.status(found ? 200 : 404).json({ message: 'No' });",
  "res.status(status).json({ message: 'No' });",
  "res.status(400).json({ 'message': 'No' });",
  "res.setHeader('X', 'y').status(400).json({ message: 'No' });",
  "const refused = { status: 429, body: { success: false, message: 'No' } };",
];
const LEFT_ALONE = [
  "res.status(400).json({ error: 'No' });",
  "res.status(400).json({ error: 'No', message: 'And why' });",
  "res.status(200).json({ message: 'Saved' });",
  "res.status(created ? 201 : 200).json({ message: 'Saved' });",
  "res.json({ message: 'Saved' });",
  'res.status(400).json(refused.body);',
  'res.status(400).json({ ...refused.body, message });',
  'res.status(400).json({ success: false });',
  "// res.status(400).json({ message: 'No' });",
  "const done = { status: 200, body: { message: 'Saved' } };",
  "const listed = { status: 429, body: { error: 'No' } };",
];

test('the detector counts them however they are written, and nothing else', () => {
  for (const line of COUNTED) assert.equal(messageOnlyLines(line).length, 1, line);
  for (const line of LEFT_ALONE) assert.deepEqual(messageOnlyLines(line), [], line);
  assert.deepEqual(messageOnlyLines([...COUNTED, ...LEFT_ALONE].join('\n')).length, COUNTED.length);
  assert.throws(() => messageOnlyLines('res.status('), /can't be read/, 'a file that can not be read is not a clean one');
});
