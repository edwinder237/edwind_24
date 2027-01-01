// Run with: node --test tests/unit/activityLinks.test.mjs
// Activity links: only empty, http or https are saved or opened.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, callRoute, transaction } from '../helpers/stubDb.mjs';
import { refusalText } from '../../src/utils/refusalText.js';

register('../helpers/routeLoader.mjs', import.meta.url);

const { httpLink, readContentUrl } = await import('../../src/lib/learning/activityLinks.js');

const A = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

// ---------- the routes ----------

function buildDb() {
  const course = { id: 10, sub_organizationId: 1, version: '1.0.0', authorName: 'A' };
  const module = { id: 101, courseId: 10, course };
  const db = {
    courses: model([course]),
    user: model([]), // the course history looks up the signed-in person's name
    modules: model([module]),
    activities: model([{ id: 1001, moduleId: 101, module, title: 'Old', contentUrl: 'docs/old-page' }]),
    course_audit_logs: model([]),
  };
  db.$transaction = transaction(db);
  return db;
}
let db = buildDb();
globalThis.prisma = new Proxy({}, { get: (_, name) => db[name] });
const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const create = await load('courses/createActivity.js');
const update = await load('courses/updateActivity.js');

// ---------- the rule ----------


test('httpLink: http and https open; a link typed without a scheme is read as https; others do not', () => {
  assert.equal(httpLink('https://example.test/a'), 'https://example.test/a');
  assert.equal(httpLink(' http://example.test/a '), 'http://example.test/a');
  assert.equal(httpLink('example.test/page'), 'https://example.test/page');
  for (const value of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'mailto:a@example.test', 'vbscript:x', '', '   ', null, 42, 'https://user:pw@example.test']) {
    assert.equal(httpLink(value), null, String(value));
  }
});

test('readContentUrl: empty clears, unchanged saved values stay, anything else must be http(s)', () => {
  assert.equal(readContentUrl(undefined), undefined);
  assert.equal(readContentUrl(null), '');
  assert.equal(readContentUrl(''), '');
  assert.equal(readContentUrl('example.test/x'), 'https://example.test/x');
  assert.throws(() => readContentUrl('ftp-not-a-scheme'), /http/, 'a host without a dot');
  assert.throws(() => readContentUrl('javascript:alert(1)'), /http/);
  assert.throws(() => readContentUrl({ href: 'x' }), /http/);
  // Saved before this rule, sent back unchanged by the edit form
  assert.equal(readContentUrl('javascript:old', 'javascript:old'), 'javascript:old');
  assert.throws(() => readContentUrl('javascript:new', 'javascript:old'), /http/);
});

// ---------- the routes ----------

test('createActivity and updateActivity: links checked on save', async () => {
  db = buildDb();
  assert.equal((await callRoute(create, 'POST', { orgContext: A, body: { title: 'T', moduleId: 101, contentUrl: 'javascript:alert(1)' } })).statusCode, 400);
  assert.equal(db.activities.rows.length, 1, 'nothing created');
  const created = await callRoute(create, 'POST', { orgContext: A, body: { title: 'T', moduleId: 101, contentUrl: 'example.test/page' } });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.activity.contentUrl, 'https://example.test/page');

  const activity = () => db.activities.rows.find((a) => a.id === 1001);
  assert.equal((await callRoute(update, 'PUT', { orgContext: A, body: { id: 1001, title: 'Kept', contentUrl: 'docs/old-page' } })).statusCode, 200, 'unchanged saved link');
  assert.equal(activity().contentUrl, 'docs/old-page');
  assert.equal((await callRoute(update, 'PUT', { orgContext: A, body: { id: 1001, contentUrl: 'data:text/html,x' } })).statusCode, 400);
  assert.equal(activity().contentUrl, 'docs/old-page', 'nothing changed');
  assert.equal((await callRoute(update, 'PUT', { orgContext: A, body: { id: 1001, contentUrl: '' } })).statusCode, 200);
  assert.equal(activity().contentUrl, '');
});

test('the agenda steps open and send activity links only through httpLink', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../../src/sections/apps/project-manager/Poject-page/Agenda-tab/features/modules/components/VerticalLinearStepper.js', import.meta.url), 'utf8');
  assert.ok(!/window\.open\(\s*activitie\.contentUrl/.test(source), 'no raw link opened');
  assert.ok(!/moduleUrl:\s*currentActivity\.contentUrl/.test(source), 'no raw link sent');
  assert.match(source, /const link = httpLink\(activitie\.contentUrl\);\s*if \(link\) window\.open\(link, '_blank', 'noopener,noreferrer'\)/);
});

test('httpLink: each form of a link typed without a scheme', () => {
  const cases = [
    ['example.com/page', 'https://example.com/page'],
    ['//host.com/x', 'https://host.com/x'],
    ['example.com:8080/page', 'https://example.com:8080/page'],
    ['example.com:8080', 'https://example.com:8080/'],
    ['/files/x.pdf', null],
    ['./x', null],
    ['../x', null],
    ['.hidden.com', null],
    ['docs/page', null],
    ['files', null],
    ['localhost:3000', null],
    ['a.b:12abc', null],
  ];
  for (const [input, expected] of cases) assert.equal(httpLink(input), expected, input);
});

test('readContentUrl: an older relative link stays as saved, and has no open button', () => {
  assert.equal(readContentUrl('/files/x.pdf', '/files/x.pdf'), '/files/x.pdf');
  assert.equal(httpLink('/files/x.pdf'), null, 'not opened');
  assert.throws(() => readContentUrl('/files/y.pdf', '/files/x.pdf'), /http/, 'a changed one is held to the rule');
});

test('the course cache reads "error" as well as "message"; the edit dialog stays open when saving fails', async () => {
  const { readFile } = await import('node:fs/promises');
  // The course cache gets the route's answer under "data"
  const cache = await readFile(new URL('../../src/store/api/courseApi.js', import.meta.url), 'utf8');
  assert.match(cache, /export const errorMessage = \(error, fallback = '[^']+'\) => refusalText\(error, fallback\);/);
  assert.equal(refusalText({ status: 400, data: { error: 'Only here' } }, 'General'), 'Only here');
  assert.equal(refusalText({ status: 400, data: { error: 'Short', message: 'In words' } }, 'General'), 'In words');
  const screen = await readFile(new URL('../../src/sections/apps/courses/components/content/CourseContent.js', import.meta.url), 'utf8');
  assert.match(screen, /const saved = await dispatch\(updateActivity\(editingActivity\.id, updatedData\)\);\s*\/\/[^\n]*\n\s*if \(saved !== false\) handleCloseEditActivityDialog\(\);/);
});

test('httpLink: a file name typed alone is not a website; with https:// in front it is', () => {
  for (const name of ['slides.pdf', 'video.mov', 'archive.zip', 'report.docx', 'deck.PPTX', 'sheet.xlsx', 'data.csv', 'notes.txt',
    'clip.mp4', 'audio.mp3', 'photo.png', 'photo.jpg', 'photo.jpeg', 'anim.gif', 'old.doc', 'old.ppt', 'old.xls', '//slides.pdf', 'slides.pdf?x=1']) {
    assert.equal(httpLink(name), null, name);
  }
  assert.equal(httpLink('https://slides.pdf'), 'https://slides.pdf/');
  assert.equal(httpLink('example.com/slides.pdf'), 'https://example.com/slides.pdf', 'with a path it is a link');
  assert.equal(httpLink('example.com'), 'https://example.com/');
});

test('the course content\'s activity update answers false when saving fails', async () => {
  const { readFile } = await import('node:fs/promises');
  const store = await readFile(new URL('../../src/store/api/courseContentApi.js', import.meta.url), 'utf8');
  const start = store.indexOf('export const updateActivity = ');
  const action = store.slice(start, store.indexOf('\nexport const', start + 1)).trimEnd();
  assert.match(action, /\} catch \(error\) \{[\s\S]*return false;\s*\}\s*\};\s*(\/\*\*[^\n]*\*\/)?$/, 'the catch ends with return false');
  assert.match(action, /return true;/);
});

test('the add-activity dialog stays open with what was typed when saving fails', async () => {
  const { readFile } = await import('node:fs/promises');
  const store = await readFile(new URL('../../src/store/api/courseContentApi.js', import.meta.url), 'utf8');
  const start = store.indexOf('export const createActivity = ');
  const action = store.slice(start, store.indexOf('\nexport const', start + 1)).trimEnd();
  assert.match(action, /return true;/);
  assert.match(action, /\} catch \(error\) \{[\s\S]*return false;\s*\}\s*\};\s*(\/\*\*[^\n]*\*\/)?$/, 'the catch ends with return false');

  const screen = await readFile(new URL('../../src/sections/apps/courses/components/content/CourseContent.js', import.meta.url), 'utf8');
  assert.match(screen, /const saved = selectedModuleId \? await dispatch\(createActivity\(activityData\)\) : true;\s*\/\/[^\n]*\n\s*if \(saved !== false\) handleCloseAddActivityDialog\(\);/);
  assert.match(screen, /saved = await onAddActivity\(\{[\s\S]*?\}\);[\s\S]*?\/\/ Saving failed[^\n]*\n\s*if \(saved === false\) return;\s*\/\/ Reset form/);
});

test('the add-activity dialog saves once: repeat clicks are ignored and the button is off while saving', async () => {
  const { readFile } = await import('node:fs/promises');
  const screen = await readFile(new URL('../../src/sections/apps/courses/components/content/CourseContent.js', import.meta.url), 'utf8');
  const start = screen.indexOf('const AddActivityDialog = (');
  const dialog = screen.slice(start, screen.indexOf('\nconst ', start + 1) > 0 ? screen.indexOf('\n};\n', start) : undefined);
  const handleAdd = dialog.slice(dialog.indexOf('const handleAdd = async () => {'), dialog.indexOf('const handleClose = () => {'));
  assert.match(handleAdd, /^const handleAdd = async \(\) => \{\s*if \(savingRef\.current\) return;/, 'a click during a save does nothing');
  assert.match(handleAdd, /savingRef\.current = true;\s*setSaving\(true\);[\s\S]*await onAddActivity\(/, 'marked as saving before the save starts');
  assert.match(handleAdd, /\} finally \{\s*stopSaving\(\);\s*\}/, 'reset on success and on failure');
  assert.match(dialog, /const handleClose = \(\) => \{\s*stopSaving\(\);/, 'reset when closed');
  assert.match(dialog, /useEffect\(\(\) => \{\s*if \(!open\) stopSaving\(\);\s*\}, \[open\]\);/, 'reset when closed from outside');
  assert.match(dialog, /disabled=\{saving \|\| !formData\.title\.trim\(\)\}/, 'the button is off while saving');
});
