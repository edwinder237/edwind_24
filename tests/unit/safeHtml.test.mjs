// Run with: node --test tests/unit/safeHtml.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, escapeHtmlWithBreaks, headerToken, oneLine, safeHttpUrl, safeTimeZone } from '../../src/lib/email/safeHtml.js';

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

test('a subject is one line', () => {
  assert.equal(oneLine('Training Session: Intro\r\nBcc: x@evil.test | Project'), 'Training Session: Intro Bcc: x@evil.test | Project');
  assert.equal(oneLine('  a\tb\u2028c\u2029d  '), 'a b c d');
  assert.equal(oneLine('x'.repeat(400)).length, 250);
  assert.equal(oneLine('x'.repeat(400), 20).length, 20);
  assert.equal(oneLine(null), '');
  assert.equal(oneLine(undefined), '');
  for (const text of ['a\nb', 'a\rb', '\r\n', 'a\u2028b']) {
    assert.ok(!/[\r\n\u2028\u2029]/.test(oneLine(text)));
  }
  // every other control character goes too
  assert.equal(oneLine('a\x00b\x0bc\x1bd\x7fe\u0085f'), 'a b c d e f');
  for (let code = 0; code < 32; code++) {
    assert.ok(!oneLine(`a${String.fromCharCode(code)}b`).includes(String.fromCharCode(code)), `control character ${code}`);
  }
});

test('a value for an email header keeps only plain characters', () => {
  assert.equal(headerToken('credentials'), 'credentials');
  assert.equal(headerToken('3f2a-77b1_x.9'), '3f2a-77b1_x.9');
  assert.equal(headerToken(42), '42');
  assert.equal(headerToken('x>\r\nBcc: evil@evil.test'), 'xBccevilevil.test');
  assert.equal(headerToken('<a@b>'), 'ab');
  assert.equal(headerToken(null), '');
  assert.equal(headerToken({}), 'objectObject');
  assert.equal(headerToken('a'.repeat(200)).length, 64);
  for (let code = 0; code < 128; code++) {
    const character = String.fromCharCode(code);
    if (!/[A-Za-z0-9._-]/.test(character)) assert.equal(headerToken(`a${character}b`), 'ab', `character ${code}`);
  }
});
