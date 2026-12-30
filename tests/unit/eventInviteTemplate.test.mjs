// Run with: node --test tests/unit/eventInviteTemplate.test.mjs
//
// Reads the template's source (the module itself is built by the bundler and
// cannot be loaded here) to check that every value it inserts is escaped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = readFileSync(fileURLToPath(new URL('../../src/lib/email/templates/eventInvite.js', import.meta.url)), 'utf8');

// Values the template computes itself: formatted dates and times, its own rows, a fixed address
const COMPUTED = ['startTime', 'timeRange', 'eventsHtml', 'SUPPORT_EMAIL'];

test('no value from a record or a request is inserted without escaping', () => {
  // A plain ${name} or ${a.b.c}: the whole expression is one value
  const plain = [...source.matchAll(/\$\{\s*([A-Za-z_$][\w$.?[\]'"]*)\s*\}/g)].map(match => match[1]);
  const notComputed = plain.filter(name => !COMPUTED.includes(name));
  assert.deepEqual(notComputed, [], `inserted without escaping: ${notComputed.join(', ')}`);
});

test('every event, name and title value goes through the escaping helper', () => {
  for (const value of [
    'event.title', 'event.course', 'event.location', 'event.room.name', 'event.room.location',
    'participantName', 'groupName', 'projectTitle', 'eventTimezone'
  ]) {
    assert.ok(source.includes(`escapeHtml(${value})`), `${value} should be escaped`);
    assert.ok(!source.includes('${' + value + '}'), `${value} must not be inserted as it is`);
  }
  assert.ok(source.includes('escapeHtmlWithBreaks(event.description)'));
  assert.ok(!/event\.description\.replace\(/.test(source), 'the description must be escaped before its line breaks are kept');
});

test('the meeting link is used only as a checked web address', () => {
  assert.match(source, /const meetingLink = safeHttpUrl\(event\.meetingLink\);/);
  assert.match(source, /href="\$\{escapeHtml\(meetingLink\)\}"/);
  assert.ok(!source.includes('href="${event.meetingLink}"'));
});

test('the helpers come from the shared module', () => {
  assert.match(source, /import \{ escapeHtml, escapeHtmlWithBreaks, safeHttpUrl \} from '\.\.\/safeHtml\.js';/);
});
