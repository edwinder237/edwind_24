// Run with: node --test tests/unit/trainingRecords.test.mjs
// The records of the training report: which ones a filter gives, page by page, and what a report
// that does not hold all of them says about itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { makeRes } from '../helpers/stubDb.mjs';
import { SHIFT, twinOf, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const { default: route } = await import('../../src/pages/api/training-records/index.js');
const { MAX_RECORDS } = await import('../../src/lib/training/trainingRecords.js');
const { describeRecords, generateSignOffSheetData, isPartOf, toCSV } = await import('../../src/sections/apps/project-manager/analytics/utils/dataProcessing.js');

const at = (day, hour) => new Date(`2027-01-0${day}T${hour}:00:00Z`);
const link = (rows, model, id, change) => rows[model].push({ ...rows[model].find((row) => row.id < SHIFT), id, ...change });

/** The own organization has four course events: 1951 to 1953 start together, 1960 a day later. The other has the same. */
function records() {
  const rows = twoOrganizations();
  link(rows, 'training_recipients', 1103, { name: 'Second client' });
  link(rows, 'project_participants', 1403, { projectId: 1302, participantId: 'own-person-3' });
  Object.assign(rows.participants.find((row) => row.id === 'own-person-3'), { trainingRecipientId: 1103, roleId: null });
  link(rows, 'courses', 1703, { title: 'Second course' });
  link(rows, 'topics', 1605, { title: 'Second topic' });
  link(rows, 'course_topics', 1606, { courseId: 1703, topicId: 1605 });
  link(rows, 'events', 1960, { projectId: 1302, courseId: 1703, start: at(6, '09'), end: at(6, '11') });
  link(rows, 'event_instructors', 1961, { eventId: 1960, instructorId: 1502 });
  for (const [id, eventsId, enrolleeId, attendance_status] of [
    [1965, 1951, 1402, 'present'], [1966, 1952, 1401, 'late'], [1967, 1952, 1402, 'absent'], [1968, 1953, 1401, 'not_needed'], [1969, 1960, 1403, 'present']
  ]) link(rows, 'event_attendees', id, { eventsId, enrolleeId, attendance_status });
  // The assessments' course has a current and an older score of the first person
  link(rows, 'participant_assessment_scores', 1766, { attemptNumber: 2, scorePercentage: 90, passed: true, isCurrent: false });
  return rows;
}
const ALL = ['1960-1969', '1953-1968', '1952-1966', '1952-1967', '1951-1957', '1951-1965'];

async function ask(query = {}, rows = records()) {
  store = createSchemaDb(rows);
  const res = makeRes();
  await route.GET({ query, orgContext: { subOrganizationIds: [1001, 1002] } }, res);
  assert.equal(res.statusCode, 200);
  return res.body;
}
const ids = async (query, rows) => (await ask(query, rows)).data.map((record) => record.id);

test('the newest event comes first; events that start together keep one order', async () => {
  assert.deepEqual(await ids(), ALL);
  const turned = records();
  turned.event_attendees.reverse();
  turned.events.reverse();
  assert.deepEqual(await ids({}, turned), ALL);
});

for (const [what, query, expected] of [
  ['project', { projectId: '1302' }, ['1960-1969']],
  ['projects, which count before the project', { projectId: '1301', projects: ['1302'] }, ['1960-1969']],
  ['course', { courses: '1703' }, ['1960-1969']],
  ['courses, as axios sends them', { 'courses[]': ['1701', '1703'] }, ALL],
  ['instructor', { instructors: ['1501'] }, ['1951-1957', '1951-1965']],
  ['person', { participants: 'own-person' }, ['1953-1968', '1952-1966', '1951-1957']],
  ['company', { companies: ['Second client'] }, ['1960-1969']],
  ['training recipient', { trainingRecipients: 'Own recipient' }, ALL.slice(1)],
  ['company and training recipient, both', { companies: 'Second client', trainingRecipients: 'Own recipient' }, []],
  ['topic', { topics: 'Second topic' }, ['1960-1969']],
  ['completed', { status: 'Completed' }, ['1960-1969', '1952-1966', '1951-1965']],
  ['not completed', { status: ['Not Completed'] }, ['1952-1967']],
  ['scheduled', { status: 'Scheduled' }, ['1951-1957']],
  ['not started: any other attendance', { status: 'Not Started' }, ['1953-1968']],
  ['two statuses', { status: ['Not Started', 'Scheduled'] }, ['1953-1968', '1951-1957']],
  ['a status that does not exist', { status: 'Nonsense' }, []],
  ['from a day', { startDate: '2027-01-06' }, ['1960-1969']],
  ['until a day', { endDate: '2027-01-06' }, ALL.slice(1)],
  ['several filters together', { projects: '1301', status: 'Completed', participants: 'own-person-2' }, ['1951-1965']],
  ['an empty filter is no filter', { courses: '', 'topics[]': [], projectId: '' }, ALL]
]) {
  test(`filter: ${what}`, async () => {
    const { data, pagination } = await ask(query);
    assert.deepEqual([data.map(({ id }) => id), pagination.total], [expected, expected.length]);
  });
}

test('the other organization\'s ids and names give nothing', async () => {
  for (const query of [{ projectId: 1301 + SHIFT }, { courses: 1703 + SHIFT }, { instructors: 1501 + SHIFT }, { participants: twinOf('own-person') }, { companies: 'Foreign recipient' }, { topics: 'Foreign topic' }]) {
    assert.deepEqual(await ids(query), [], JSON.stringify(query));
  }
});

test('an own record that is linked to something of the other organization: its name neither filters nor shows', async () => {
  const foreign = (id) => id + SHIFT;
  const links = {
    'a topic': [(rows) => { rows.course_topics.find(({ id }) => id === 1606).topicId = foreign(1601); }, { topics: 'Foreign topic' }],
    'a course': [(rows) => {
      rows.events.find(({ id }) => id === 1960).courseId = foreign(1701);
      link(rows, 'course_topics', 1607, { courseId: foreign(1701), topicId: 1605 });
    }, { topics: 'Second topic' }],
    'a client': [(rows) => { rows.participants.find(({ id }) => id === 'own-person-3').trainingRecipientId = foreign(1101); }, { companies: 'Foreign recipient' }],
    'a person': [(rows) => { rows.participants.find(({ id }) => id === 'own-person-3').sub_organization = foreign(1001); }, { companies: 'Second client' }],
    'an instructor': [(rows) => { rows.event_instructors.find(({ id }) => id === 1961).instructorId = foreign(1501); }, null]
  };
  for (const [what, [change, filter]] of Object.entries(links)) {
    const rows = records();
    change(rows);
    if (filter) assert.deepEqual(await ids(filter, rows), [], `${what}, as a filter`);
    const { data } = await ask({}, rows);
    assert.deepEqual(data.map(({ id }) => id), ALL, `${what}: the record itself stays`);
    assert.ok(!/foreign/i.test(JSON.stringify(data)), `${what}, shown`);
  }
});

test('only events of the organization\'s courses, and none that was deleted', async () => {
  for (const change of [{ deletedAt: new Date() }, { eventType: 'other' }, { eventType: null }, { courseId: null }]) {
    const rows = records();
    Object.assign(rows.events.find((row) => row.id === 1952), change);
    const { data, pagination } = await ask({}, rows);
    assert.deepEqual([data.map(({ id }) => id), pagination.total], [ALL.filter((id) => !id.startsWith('1952')), 4], JSON.stringify(change));
  }
});

test('a page holds its own records and no others, and every page says how many there are', async () => {
  for (const limit of [1, 2, 4, 5, 6, 7]) {
    const seen = [];
    const pages = Math.ceil(ALL.length / limit);
    for (let page = 1; page <= pages; page += 1) {
      const { data, pagination } = await ask({ page: String(page), limit: String(limit) });
      assert.deepEqual(pagination, { page, limit, total: 6, pages });
      assert.ok(data.length <= limit);
      seen.push(...data.map(({ id }) => id));
    }
    assert.deepEqual(seen, ALL, `${limit} on a page`);
  }
  assert.deepEqual((await ask({ page: '99' })).data, []);
  assert.deepEqual((await ask({ page: '9007199254740991' })).data, []);
});

test('one request never reads more than the limit', async () => {
  const many = records();
  for (let i = 0; i < MAX_RECORDS + 20; i += 1) {
    link(many, 'events', 3000 + i, { start: at(3, '09'), end: at(3, '10') });
    link(many, 'event_attendees', 3000 + i, { eventsId: 3000 + i });
  }
  for (const query of [{}, { limit: '1000000' }]) {
    const { data, pagination } = await ask(query, structuredClone(many));
    assert.deepEqual([data.length, pagination.total, pagination.limit, pagination.pages], [MAX_RECORDS, MAX_RECORDS + 26, MAX_RECORDS, 2]);
    assert.deepEqual(data.slice(0, 6).map(({ id }) => id), ALL);
  }
});

test('a number or a date that is none is refused', async () => {
  for (const query of [{ page: '0' }, { page: 'x' }, { limit: '-1' }, { projectId: '1301x' }, { courses: ['1701', 'x'] }, { assessments: 'x' }, { startDate: 'x' }, { endDate: 'x' }]) {
    await assert.rejects(ask(query), { statusCode: 400 }, JSON.stringify(query));
  }
});

test('a record says who, what, when and how it went', async () => {
  const [newest] = (await ask()).data;
  assert.deepEqual(
    [newest.participantName, newest.participantCompany, newest.participantRole, newest.courseId, newest.courseName, newest.courseTopics, newest.instructorName, newest.projectName],
    ['Own person-3', 'Second client', 'No Role', 1703, 'Second course', ['Second topic'], 'Own instructor 1502', 'Own second project']
  );
  assert.deepEqual([newest.status, newest.duration, newest.completionDate, newest.startedDate, newest.passed, newest.score], ['Completed', 120, '2027-01-06', '2027-01-06', true, null]);
  const scheduled = (await ask({ status: 'Scheduled' })).data[0];
  assert.deepEqual([scheduled.duration, scheduled.completionDate, scheduled.passed, scheduled.instructorId], [null, null, false, 1501]);
});

test('the current score of the first chosen assessment is shown', async () => {
  const [record] = (await ask({ assessments: ['1761', '1765'], status: 'Scheduled' })).data;
  assert.deepEqual([record.score, record.passed, record.assessmentAttempts, record.assessment.assessmentName], [50, false, 1, 'Own assessment']);
  assert.equal((await ask({ assessments: ['1765', '1761'], status: 'Scheduled' })).data[0].assessment, null);
  const other = await ask({ assessments: '1761' }, (() => { const rows = records(); rows.course_assessments.find((row) => row.id === 1761).courseId = twinOf(1701); return rows; })());
  assert.ok(other.data.every(({ assessment }) => assessment === null));
});

test('a course of another organization is not named: the event\'s own title is', async () => {
  const rows = records();
  rows.events.find((row) => row.id === 1960).courseId = twinOf(1701);
  const [record] = (await ask({ projectId: '1302' }, rows)).data;
  assert.deepEqual([record.courseId, record.courseName, record.courseTopics], [null, 'Own event 1951', []]);
});

test('a report that holds only the newest records says so, on the screen and on what leaves the app', async () => {
  assert.deepEqual([describeRecords(100, 300), describeRecords(300, 300), describeRecords(1, 1), describeRecords(0, 0)], ['Newest 100 of 300 records', '300 records', '1 record', '0 records']);
  assert.deepEqual([isPartOf(100, 101), isPartOf(100, 100)], [true, false]);
  const { data } = await ask();
  const [first, second, ...rest] = toCSV(data, 'Newest 6 of 300 records').split('\n');
  assert.equal(first, 'Newest 6 of 300 records');
  assert.match(second, /^PARTICIPANT,COMPANY,/);
  assert.equal(rest.length, 6);
  assert.match(toCSV(data), /^PARTICIPANT,COMPANY,/);
  assert.equal(generateSignOffSheetData(data, 1701, 'Newest 6 of 300 records').note, 'Newest 6 of 300 records');
  assert.equal(generateSignOffSheetData(data, 1701).note, null);
});
