// Run with: node --test tests/unit/safeHtml.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, escapeHtmlWithBreaks, safeHttpUrl, safeTimeZone } from '../../src/lib/email/safeHtml.js';

test('markup characters are escaped', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(escapeHtml(`a & b 'c'`), 'a &amp; b &#039;c&#039;');
  assert.equal(escapeHtml('"><img src=x onerror=alert(1)>'), '&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
});

test('values that are not text are turned into text, and nothing becomes empty', () => {
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(0), '0');
  assert.equal(escapeHtml(42), '42');
  assert.equal(escapeHtml({ toString: () => '<b>' }), '&lt;b&gt;');
});

test('line breaks are kept after escaping', () => {
  assert.equal(escapeHtmlWithBreaks('one\n<two>\r\nthree'), 'one<br>&lt;two&gt;<br>three');
  assert.equal(escapeHtmlWithBreaks(null), '');
});

test('only http and https addresses are accepted as links', () => {
  assert.equal(safeHttpUrl('https://meet.example.test/room?x=1'), 'https://meet.example.test/room?x=1');
  assert.equal(safeHttpUrl(' http://example.test '), 'http://example.test/');
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<script>', 'file:///etc/passwd', 'vbscript:x', 'ftp://example.test', '//example.test', 'example.test', '', '   ', null, undefined, 5, {}, ['https://example.test']]) {
    assert.equal(safeHttpUrl(bad), null, `${JSON.stringify(bad)} must be refused`);
  }
  assert.equal(safeHttpUrl('https://user:secret@example.test/'), null);
  assert.equal(safeHttpUrl(`https://example.test/${'a'.repeat(2100)}`), null);
});

test('a link with quotes cannot leave its attribute once escaped', () => {
  const link = safeHttpUrl('https://example.test/"onmouseover="x');
  assert.ok(!escapeHtml(link).includes('"'));
});

test('a time zone is used only if the date functions know it', () => {
  assert.equal(safeTimeZone('America/Toronto'), 'America/Toronto');
  assert.equal(safeTimeZone('UTC'), 'UTC');
  assert.equal(safeTimeZone('Not/AZone'), 'UTC');
  assert.equal(safeTimeZone('<script>', 'America/Edmonton'), 'America/Edmonton');
  assert.equal(safeTimeZone(null), 'UTC');
  assert.equal(safeTimeZone(''), 'UTC');
  assert.equal(safeTimeZone({}), 'UTC');
});
