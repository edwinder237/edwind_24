// Run with: node --test tests/unit/icsText.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { escapeIcal, icalAddress, quoteIcalName } from '../../src/lib/email/icsText.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('text keeps to its own line', () => {
  assert.equal(escapeIcal('a\r\nATTENDEE:mailto:x@evil.test'), 'a\\nATTENDEE:mailto:x@evil.test');
  assert.equal(escapeIcal('a\rb\nc'), 'a\\nb\\nc');
  assert.equal(escapeIcal('one; two, three\\'), 'one\\; two\\, three\\\\');
  assert.equal(escapeIcal(null), '');
  assert.equal(escapeIcal(5), '5');
});

test('a name is one quoted value', () => {
  assert.equal(quoteIcalName('Ana Diaz'), '"Ana Diaz"');
  assert.equal(quoteIcalName('X:mailto:evil@evil.test;ROLE=CHAIR'), '"X:mailto:evil@evil.test;ROLE=CHAIR"');
  assert.equal(quoteIcalName('A "quoted" name'), '"A \'quoted\' name"');
  assert.equal(quoteIcalName('line\r\nATTENDEE:mailto:x@evil.test'), '"line ATTENDEE:mailto:x@evil.test"');
  assert.equal(quoteIcalName(undefined), '""');
  for (const name of ['a"b', 'a\nb', 'a\rb', '"', '\r\n']) {
    const inner = quoteIcalName(name).slice(1, -1);
    assert.ok(!/["\r\n]/.test(inner), `${JSON.stringify(name)} must not break out of its quotes`);
  }
});

test('an address cannot start a new line or a new value', () => {
  assert.equal(icalAddress('ana@example.test'), 'ana@example.test');
  assert.equal(icalAddress('ana@example.test\r\nATTENDEE:mailto:x@evil.test'), 'ana@example.testATTENDEEmailtox@evil.test');
  assert.equal(icalAddress(null), '');
});

test('the calendar file uses them for every name and address it writes', () => {
  const source = readFileSync(`${root}src/lib/email/icsGenerator.js`, 'utf8');
  assert.match(source, /import \{ escapeIcal, quoteIcalName, icalAddress \} from '\.\/icsText\.js';/);
  assert.ok(!/CN=\$\{(?!quoteIcalName\()/.test(source), 'every CN value must be quoted');
  assert.ok(!/mailto:\$\{(?!icalAddress\(|ADMIN_EMAIL\})/.test(source), 'every address must be cleaned');
  assert.equal((source.match(/CN=\$\{quoteIcalName\(/g) || []).length, 4);
});
