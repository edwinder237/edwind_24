// Run with: node --test tests/unit/scheduleFont.test.mjs
// The schedule's font comes from our own files (public/fonts/ubuntu): in the preview, in the print window and in a mail.
// A mail is not a page of ours, and nor is the preview's frame: both may only load it when our answers say so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

process.env.NEXT_PUBLIC_APP_URL = 'https://made-up.test';
const { buildTrainerScheduleHtml } = await import('../../src/lib/projects/trainerScheduleHtml.js');
const config = createRequire(import.meta.url)('../../next.config.js')('phase-production-server');
const FONTS = new URL('../../public/fonts/ubuntu/', import.meta.url);
const html = buildTrainerScheduleHtml({ projectTitle: 'Made up', events: [{ id: 1, title: 'Opening', start: '2026-03-02T14:00:00Z', end: '2026-03-02T15:00:00Z' }] });
const css = readFileSync(new URL('ubuntu.css', FONTS), 'utf8');

test('the schedule asks for its one font at our own address, in full', () => {
  assert.deepEqual([...html.matchAll(/<link [^>]*href="([^"]+)"/g)].map(([, address]) => address), ['https://made-up.test/fonts/ubuntu/ubuntu.css']);
  assert.doesNotMatch(html, /fonts\.g/);
  const first = [...html.matchAll(/font-family: ?'?([\w ]+)'?,/g)].map(([, name]) => name);
  assert.ok(first.length > 5);
  assert.deepEqual([...new Set(first)], [...new Set([...css.matchAll(/font-family: '([^']+)'/g)].map(([, name]) => name))], 'the font it names is the one in the file');
});

test('every file of the font is there, with its licence beside it', () => {
  const files = [...css.matchAll(/url\(([^)]+)\)/g)].map(([, file]) => file);
  assert.equal(files.length, 6);
  for (const file of files) {
    assert.ok(existsSync(new URL(file, FONTS)), file);
    assert.equal(readFileSync(new URL(file, FONTS)).subarray(0, 4).toString(), 'wOF2', file);
  }
  const licence = readFileSync(new URL('LICENCE.txt', FONTS), 'utf8');
  assert.match(licence, /^Copyright 2011 Canonical Ltd\./);
  assert.match(licence, /UBUNTU FONT LICENCE Version 1\.0/);
});

test('our answers let a mail and the preview\'s frame load it, also at the app\'s other addresses', async () => {
  const rules = await config.headers();
  const fonts = rules.find(({ source }) => source === '/fonts/(.*)');
  assert.deepEqual(fonts.headers, [{ key: 'Access-Control-Allow-Origin', value: '*' }]);
  const page = rules.flatMap(({ headers }) => headers).find(({ key }) => key === 'Content-Security-Policy').value.split('; ');
  for (const kind of ['style-src', 'font-src']) assert.ok(page.find((rule) => rule.startsWith(`${kind} `)).split(' ').includes('https://made-up.test'), kind);
  // No other answer of ours may be read by any site
  assert.deepEqual(rules.filter(({ headers }) => headers.some(({ key }) => /^Access-Control/i.test(key))).map(({ source }) => source), ['/fonts/(.*)']);
});

test('of the app\'s address only the scheme, the host and the port reach the policy; what could change it names nothing', async () => {
  const require = createRequire(import.meta.url);
  const file = require.resolve('../../next.config.js');
  const policy = async (address) => {
    const before = process.env.NEXT_PUBLIC_APP_URL;
    if (address === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = address;
    delete require.cache[file];
    try {
      const rules = await require(file)('phase-production-server').headers();
      return rules.flatMap(({ headers }) => headers).find(({ key }) => key === 'Content-Security-Policy').value;
    } finally {
      process.env.NEXT_PUBLIC_APP_URL = before;
      delete require.cache[file];
    }
  };
  const bare = await policy(undefined);
  assert.match(bare, /; style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com; font-src 'self' https:\/\/fonts\.gstatic\.com; /);

  const named = (origin) => bare.replace(/(https:\/\/fonts\.(?:googleapis|gstatic)\.com);/g, `$1 ${origin};`);
  for (const [address, origin] of [
    ['https://made-up.test', 'https://made-up.test'], ['https://made-up.test/', 'https://made-up.test'], ['https://made-up.test/a/path?x=1;y#z', 'https://made-up.test'],
    ['https://somebody:word@made-up.test:8443/', 'https://made-up.test:8443'], ['HTTP://LocalHost:8081', 'http://localhost:8081']
  ]) assert.equal(await policy(address), named(origin), address);

  for (const address of [
    '', ' ', 'made-up.test', 'https://made-up.test; script-src *', 'https://made-up.test;script-src', 'https://made-up.test,x', 'https://*', 'https://*.test', 'https://made\'up.test',
    'ftp://made-up.test', 'data:text/css,x', 'javascript:x', 'file:///x'
  ]) assert.equal(await policy(address), bare, JSON.stringify(address));
});
