// Run with: node --test tests/unit/refusedFonts.test.mjs
// No style of the app asks for a font that the page's own policy refuses: such a font never shows, and the browser
// complains about it on every page. The calendar's code really loads here; only the document it writes its style into is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = new URL('../../', import.meta.url);
const headers = await require('../../next.config.js')('phase-production-server').headers();
const policy = headers.flatMap((rule) => rule.headers).find(({ key }) => key === 'Content-Security-Policy').value;
const allowed = policy.split('; ').find((rule) => rule.startsWith('font-src ')).split(' ').slice(1);

/** The font names in a style that ask for a file the policy refuses. An address without a host is our own */
const refused = (css) => [...css.matchAll(/@font-face\s*\{((?:"[^"]*"|'[^']*'|\\.|[^}"'\\])*)\}?/g)].filter(([, face]) => {
  const files = [...face.matchAll(/url\(\s*[\\"']*([^"')\\]+)/g)].map(([, file]) => file);
  return files.some((file) => !(/^[a-z][a-z0-9+.-]*:|^\/\//i.test(file) ? allowed.includes(URL.parse(file, 'https://our.own')?.origin) : allowed.includes("'self'")));
}).map(([, face]) => face.match(/font-family:\s*[\\"']*([\w -]+)/)?.[1]);

const filesOf = (folder, kind) => readdirSync(new URL(folder, ROOT), { recursive: true }).filter((file) => kind.test(file)).map((file) => `${folder}${file}`);
const refusedIn = (files) => files.flatMap((file) => refused(readFileSync(new URL(file, ROOT), 'utf8')).map((font) => `${font} in ${file}`));

test('this test sees what the policy refuses', () => {
  const face = (file) => refused(`a{b:c}@font-face { font-family: 'Made up'; src: ${file} format('woff2'); }d{e:f}`);
  for (const file of ['url(data:font/woff2;base64,AAAA)', 'url("data:application/x-font-ttf;charset=utf-8;base64,AA}AA")', 'url(https://made-up.test/a.woff2)', 'url(//made-up.test/a.woff2)', "url(a.woff2), url('blob:x')"]) assert.deepEqual(face(file), ['Made up'], file);
  for (const file of ['url(a.woff2)', "url('/fonts/a.woff2')", 'url(https://fonts.gstatic.com/s/a.woff2)', 'local("Made up")']) assert.deepEqual(face(file), [], file);
  assert.deepEqual(allowed.filter((source) => /^\*|^data:|^blob:|^https?:$/.test(source)), [], 'and the policy is not opened to get there');
});

test('our own styles ask for no such font, nor do the ones we take from a package', () => {
  const src = filesOf('src/', /\.(js|css)$/);
  const taken = src.flatMap((file) => [...readFileSync(new URL(file, ROOT), 'utf8').matchAll(/^import ['"]([\w@][^'"]*\.css)['"]/gm)]).map(([, name]) => `node_modules/${name}`).filter((file) => existsSync(new URL(file, ROOT)));
  assert.ok(taken.length > 0);
  assert.deepEqual(refusedIn([...src, ...filesOf('public/', /\.(css|html)$/), ...taken]), []);
});

test('the calendar\'s style asks for no such font once the agenda has loaded it', async () => {
  const load = (await import('../helpers/drawnScreen.cjs')).default.load;
  const rules = [];
  const style = { isConnected: true, setAttribute: () => {}, sheet: { cssRules: rules, insertRule: (cssText, at) => rules.splice(at, 0, { cssText }), deleteRule: (at) => rules.splice(at, 1) } };
  const { createElement } = document;
  let written = false;
  Object.assign(document, { createElement: (tag) => (tag === 'style' ? (written = true, style) : createElement(tag)), querySelector: (what) => (written && what === 'style[data-fullcalendar]' ? style : null) });
  await load('sections/apps/project-manager/Poject-page/Agenda-tab/views/calendar/index.js');
  const css = rules.map(({ cssText }) => cssText);
  assert.ok(css.length > 200, 'the calendar has written its style');
  assert.ok(css.some((rule) => rule.startsWith('.fc-timegrid')) && css.some((rule) => rule.startsWith('.fc .fc-daygrid')), 'of the week and of the month');
  assert.deepEqual(css.flatMap(refused), []);
});

// The checks on GitHub build the app before they run the tests; without a build there is nothing to read
test('a built app brings no other such font, whatever package it comes from', { skip: !existsSync(new URL('.next/static/', ROOT)) && 'no build here' }, () => {
  const fonts = refusedIn(filesOf('.next/static/', /\.(js|css)$/)).map((found) => found.split(' in ')[0]);
  assert.deepEqual([...new Set(fonts)], ['fcicons'], 'only the calendar\'s, which the agenda takes out (the test above)');
});
