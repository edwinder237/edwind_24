// Run with: node --test tests/unit/responseFields.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERSON_SUMMARY_FIELDS, ORGANIZATION_SUMMARY_FIELDS, USER_FIELDS_NEVER_SENT } from '../../src/lib/api/responseFields.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

function filesUnder(directory) {
  const found = [];
  for (const name of readdirSync(join(ROOT, directory))) {
    const path = `${directory}/${name}`;
    if (statSync(join(ROOT, path)).isDirectory()) {
      found.push(...filesUnder(path));
    } else if (name.endsWith('.js')) {
      found.push(path);
    }
  }
  return found.sort();
}

// The fields of the user table, read from the schema, so the test follows the schema as it changes.
function userTableFields() {
  const schema = read('prisma/schema.prisma');
  const model = schema.slice(schema.indexOf('model User {'));
  const body = model.slice(model.indexOf('{') + 1, model.indexOf('\n}'));
  return body
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((name) => name && !name.startsWith('//') && !name.startsWith('@@'));
}

test('a person travelling inside another record is an id and a name', () => {
  assert.deepEqual(PERSON_SUMMARY_FIELDS, { id: true, name: true });
  assert.ok(Object.isFrozen(PERSON_SUMMARY_FIELDS));
});

test('the person summary names real user fields and none of the ones that never leave the server', () => {
  const fields = userTableFields();
  assert.ok(fields.includes('password') && fields.includes('workos_user_id'), 'the schema still has the fields this test is about');

  for (const field of Object.keys(PERSON_SUMMARY_FIELDS)) {
    assert.ok(fields.includes(field), `${field} is a field of the user table`);
    assert.ok(!USER_FIELDS_NEVER_SENT.includes(field), `${field} may be sent`);
  }
  assert.deepEqual([...USER_FIELDS_NEVER_SENT].sort(), ['password', 'workos_user_id']);
});

test('an organisation travelling inside another record is an id and a title', () => {
  assert.deepEqual(ORGANIZATION_SUMMARY_FIELDS, { id: true, title: true });
  assert.ok(Object.isFrozen(ORGANIZATION_SUMMARY_FIELDS));
});

test('the two project answers name the fields they send for the user and the organisation', () => {
  for (const file of ['src/pages/api/projects/fetchProjects.js', 'src/pages/api/projects/updateProject.js']) {
    const source = read(file);
    assert.match(source, /user: \{ select: PERSON_SUMMARY_FIELDS \},/, `${file}: the user by named fields`);
    assert.match(source, /organization: \{ select: ORGANIZATION_SUMMARY_FIELDS \}/, `${file}: the organisation by named fields`);
    assert.doesNotMatch(source, /\buser:\s*true\b/, `${file}: never the whole user row`);
    assert.doesNotMatch(source, /\borganization:\s*true\b/, `${file}: never the whole organisation row`);
  }
});

// The line that opens the object a given line sits in, or -1.
function openerOf(lines, index) {
  let depth = 0;
  for (let at = index - 1; at >= 0; at -= 1) {
    depth += (lines[at].match(/\}/g) || []).length - (lines[at].match(/\{/g) || []).length;
    if (depth < 0) {
      return at;
    }
  }
  return -1;
}

// True when the line sits in a count of related records (`_count: { select: { ... } }`): it counts, it sends no row.
function isInsideCount(lines, index) {
  const opener = openerOf(lines, index);
  if (opener === -1) {
    return false;
  }
  if (/\b_count\s*:/.test(lines[opener])) {
    return true;
  }
  const parent = openerOf(lines, opener);
  return /\bselect\s*:\s*\{\s*$/.test(lines[opener]) && parent !== -1 && /\b_count\s*:\s*\{\s*$/.test(lines[parent]);
}

test('no API route includes a whole user row in another record', () => {
  // `user: true` or `users: true` in an include pulls every column of the user table, sign-in details included.
  const offenders = [];
  let counted = 0;
  for (const file of filesUnder('src/pages/api')) {
    const lines = read(file).split('\n');
    lines.forEach((line, index) => {
      if (!/^\s*(user|users)\s*:\s*true\s*,?\s*(\/\/.*)?$/.test(line)) {
        return;
      }
      if (isInsideCount(lines, index)) {
        counted += 1;
      } else {
        offenders.push(`${file}:${index + 1}`);
      }
    });
  }
  assert.deepEqual(offenders, []);
  assert.ok(counted >= 5, `the check saw the counting uses it is meant to allow (${counted})`);
});
