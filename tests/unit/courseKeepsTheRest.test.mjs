// Run with: node --test tests/unit/courseKeepsTheRest.test.mjs
// Saving a part of a course: what isn't sent stays as it is, what is sent empty is emptied.
// The three screens that save a course send what is below, as they do in the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { callRoute } from '../helpers/stubDb.mjs';
import { OWN_CONTEXT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const { default: route } = await import('../../src/pages/api/courses/updateCourse.js');

const FULL = Object.freeze({
  title: 'Course', translatedTitle: 'Cours', summary: 'A summary', language: 'french', deliveryMethod: 'online', level: 'advanced',
  courseCategory: 'business', courseStatus: 'published', CourseType: 'workshop', targetAudience: '[3,4]', maxParticipants: 12, code: 'C-1',
  version: '2.1', tags: 'a,b', accessRestrictions: 'staff', certification: 'yes', resources: 'a link', goLiveDate: new Date('2027-01-04T15:30:00.000Z'),
  deadline: new Date('2027-06-30T00:00:00.000Z'), published: true, isMandatoryToAllRole: true, backgroundImg: '/a.png', authorName: 'The author'
});
const saved = () => store.tables.courses.find(({ id }) => id === 1701);

/** Saves as a browser does, so without what is undefined. Gives the answer, and which fields are another one than before */
async function save(sent, before = FULL) {
  store = createSchemaDb(twoOrganizations());
  Object.assign(saved(), structuredClone(before));
  const was = structuredClone(saved());
  const linesBefore = store.tables.course_audit_logs?.length ?? 0;
  const res = await callRoute(route, 'PUT', { body: JSON.parse(JSON.stringify({ id: 1701, title: before.title, ...sent })), orgContext: structuredClone(OWN_CONTEXT) });
  const now = saved();
  const changed = Object.fromEntries(Object.keys(now).filter((name) => name !== 'lastUpdated' && JSON.stringify(now[name]) !== JSON.stringify(was[name])).map((name) => [name, now[name]]));
  const lines = (store.tables.course_audit_logs ?? []).slice(linesBefore);
  return { status: res.statusCode, body: res.body, changed, lines };
}

test('the author\'s name on the course page: nothing else changes', async () => {
  const { status, body, changed, lines } = await save({ authorName: 'Somebody new' });
  assert.deepEqual([status, changed], [200, { authorName: 'Somebody new' }]);
  assert.equal(body.course.summary, 'A summary');
  assert.deepEqual(lines.map((line) => line.fieldChanges), [{ authorName: { from: 'The author', to: 'Somebody new' } }], 'and the history says so');
});

/** CourseSettings.js sends these of a course, filled in as it does */
const settingsOf = (course) => ({
  title: course.title || '', translatedTitle: course.translatedTitle || '', summary: course.summary || '', code: course.code || '', version: course.version || '',
  language: course.language || 'english', deliveryMethod: course.deliveryMethod || '', goLiveDate: course.goLiveDate?.toISOString() ?? null, deadline: course.deadline?.toISOString() ?? null,
  maxParticipants: course.maxParticipants ? parseInt(course.maxParticipants) : null, level: course.level || '', courseCategory: course.courseCategory || '',
  courseStatus: course.courseStatus || 'draft', targetAudience: course.targetAudience || '', certification: course.certification || '',
  published: course.published || false, isMandatoryToAllRole: course.isMandatoryToAllRole || false
});

test('the settings page: saved as it was nothing changes, and only what was changed does', async () => {
  const { changed: nothing, lines } = await save(settingsOf(FULL));
  assert.deepEqual([nothing, lines], [{}, []], 'nor a line in the history');
  const { changed } = await save({ ...settingsOf(FULL), summary: '', published: false, maxParticipants: null, deadline: null, level: 'beginner' });
  assert.deepEqual(changed, { summary: null, published: false, maxParticipants: null, deadline: null, level: 'beginner' });
});

test('the edit form sends a whole course as the list has it: nothing changes but what was changed', async () => {
  const asInTheList = { ...FULL, description: '', course_instructors: [], modules: [{ title: 'M', duration: 5 }], isActive: true, rating: null };
  assert.deepEqual((await save(asInTheList)).changed, {});
  assert.deepEqual((await save({ ...asInTheList, code: 'C-2', maxParticipants: '30' })).changed, { code: 'C-2', maxParticipants: 30 });
});

const FIELDS = Object.keys(FULL).filter((name) => name !== 'title');
for (const empty of [null, '']) {
  test(`every field that is sent as ${JSON.stringify(empty)} is emptied, and no other`, async () => {
    for (const name of FIELDS) {
      const { status, changed, lines } = await save({ [name]: empty });
      const expected = { version: {}, published: { published: false }, isMandatoryToAllRole: { isMandatoryToAllRole: false } }[name] ?? { [name]: null };
      assert.deepEqual([status, changed], [200, expected], name);
      assert.deepEqual(lines.map((line) => Object.keys(line.fieldChanges)), name in expected ? [[name]] : [], `the history of ${name}`);
    }
  });
}

test('false and 0 are values, and an update never fills in what a new course starts with', async () => {
  assert.deepEqual((await save({ published: false, isMandatoryToAllRole: false, maxParticipants: 0 })).changed, { published: false, isMandatoryToAllRole: false, maxParticipants: 0 });
  const bare = { ...Object.fromEntries(FIELDS.map((name) => [name, null])), title: 'Bare', isMandatoryToAllRole: false };
  assert.deepEqual((await save({ authorName: 'A' }, bare)).changed, { authorName: 'A' });
});

test('a date or a number that can\'t be read is refused, and nothing is saved', async () => {
  for (const [name, values] of Object.entries({ goLiveDate: ['soon', '2027-02-30', 5, {}, '0020-01-04T00:00:00.000Z'], deadline: ['x', true], maxParticipants: ['many', '12x', {}, true, 1e12] })) {
    for (const value of values) {
      const { status, body, changed } = await save({ [name]: value, summary: 'Another' });
      assert.deepEqual([status, body.code, changed], [400, 'VALIDATION_ERROR', {}], `${name} ${JSON.stringify(value)}`);
      assert.match(body.error, { goLiveDate: /^The go-live date /, deadline: /^The deadline /, maxParticipants: /^The number of participants / }[name]);
    }
  }
  assert.deepEqual((await save({ goLiveDate: '2027-02-01', deadline: '2027-03-01T10:00:00.000Z', maxParticipants: '7.9' })).changed, { goLiveDate: new Date('2027-02-01'), deadline: new Date('2027-03-01T10:00:00Z'), maxParticipants: 7 });
});

test('a strange date that was saved earlier doesn\'t stop the rest from being saved', async () => {
  const before = { ...FULL, deadline: new Date('0020-01-04T00:00:00.000Z') };
  assert.deepEqual((await save({ ...settingsOf(before), summary: 'Another' }, before)).changed, { summary: 'Another' });
});

test('the history says what each field was and is, a picture only by its kind, and a course gets no version by itself', async () => {
  const picture = `data:image/png;base64,${'A'.repeat(50_000)}`;
  const { lines, changed } = await save({ title: 'Another', code: 'C-2', version: '3.0', maxParticipants: 30, goLiveDate: '2027-02-01', backgroundImg: picture });
  assert.equal(changed.backgroundImg, picture);
  const [{ fieldChanges, previousVersion, newVersion, versionBumpType, entityType, entityId, metadata }] = lines;
  assert.deepEqual(JSON.parse(JSON.stringify(fieldChanges)), {
    title: { from: 'Course', to: 'Another' }, code: { from: 'C-1', to: 'C-2' }, version: { from: '2.1', to: '3.0' }, maxParticipants: { from: 12, to: 30 },
    goLiveDate: { from: '2027-01-04T15:30:00.000Z', to: '2027-02-01T00:00:00.000Z' }, backgroundImg: { from: '/a.png', to: 'data:image/png;base64,…' }
  });
  assert.deepEqual([lines.length, previousVersion, newVersion, versionBumpType, entityType, entityId, metadata], [1, '3.0', '3.0', null, 'course', 1701, { title: 'Another' }]);
  const back = await save({ backgroundImg: '/b.png' }, { ...FULL, backgroundImg: picture });
  assert.deepEqual(back.lines[0].fieldChanges, { backgroundImg: { from: 'data:image/png;base64,…', to: '/b.png' } });
});
