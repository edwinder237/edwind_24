import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TRACKED_FIELDS } from '../../src/lib/utils/auditLog.js';

test('the history has a word for each field that it can name', () => {
  const source = readFileSync(new URL('../../src/sections/apps/courses/components/AuditHistory/FieldChangesDiff.js', import.meta.url), 'utf8');
  const words = /const fieldLabels = \{([^}]*)\}/.exec(source)[1];
  const named = [...words.matchAll(/^ {2}(\w+): '/gm)].map(([, field]) => field);
  assert.deepEqual(Object.values(TRACKED_FIELDS).flat().filter((field) => !named.includes(field)), []);
});
