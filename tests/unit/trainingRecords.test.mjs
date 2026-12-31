// Run with: node --test tests/unit/trainingRecords.test.mjs
// The training report: which records a filter gives, page by page and in which order; its totals and
// groups over all of them; and what leaves the app.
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
const { default: summaryRoute } = await import('../../src/pages/api/training-records/summary.js');
const { COLUMNS, COLUMN_OF_GROUP, MAX_RECORDS, RECORDS_ON_SCREEN } = await import('../../src/lib/training/reportRules.js');
const { RECORDS_PER_PART } = await import('../../src/lib/training/trainingRecords.js');
const { describeRecords, generateSignOffSheetData, getColumnOrder, isPartOf, sortRecords, toCSV } = await import('../../src/sections/apps/project-manager/analytics/utils/dataProcessing.js');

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

async function ask(query = {}, rows = records(), handler = route) {
  store = createSchemaDb(rows);
  const res = makeRes();
  await handler.GET({ query, orgContext: { subOrganizationIds: [1001, 1002] } }, res);
  assert.equal(res.statusCode, 200);
  return res.body;
}
const summary = (query, rows) => ask(query, rows, summaryRoute);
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
  ['until a day, all of it', { endDate: '2027-01-06' }, ALL],
  ['until the day before', { endDate: '2027-01-05' }, ALL.slice(1)],
  ['until a moment', { endDate: '2027-01-06T10:59:59Z' }, ALL.slice(1)],
  ['one day', { startDate: '2027-01-06', endDate: '2027-01-06' }, ['1960-1969']],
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

test('an own event that is linked to a course or an instructor of the other organization is not found by that id', async () => {
  const rows = records();
  rows.events.find(({ id }) => id === 1960).courseId = 1701 + SHIFT;
  rows.event_instructors.find(({ id }) => id === 1961).instructorId = 1501 + SHIFT;
  for (const query of [{ courses: 1701 + SHIFT }, { instructors: 1501 + SHIFT }]) {
    assert.deepEqual(await ids(query, rows), [], JSON.stringify(query));
    assert.equal((await summary(query, rows)).totals.totalRecords, 0, JSON.stringify(query));
  }
  assert.equal((await ids({}, rows)).length, ALL.length);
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
  for (const [query, limit] of [[{}, RECORDS_ON_SCREEN], [{ limit: '1000000' }, MAX_RECORDS], [{ limit: '1000000', sortBy: 'completionDate' }, MAX_RECORDS]]) {
    const { data, pagination } = await ask(query, structuredClone(many));
    assert.deepEqual([data.length, pagination.total, pagination.limit, pagination.pages], [limit, MAX_RECORDS + 26, limit, Math.ceil((MAX_RECORDS + 26) / limit)]);
    if (!query.sortBy) assert.deepEqual(data.slice(0, 6).map(({ id }) => id), ALL);
  }
  assert.equal((await summary({}, many)).totals.totalRecords, MAX_RECORDS + 26, 'the totals are of all of them');
});

test('a number or a date that is none is refused', async () => {
  for (const query of [{ page: '0' }, { page: 'x' }, { limit: '-1' }, { projectId: '1301x' }, { courses: ['1701', 'x'] }, { assessments: 'x' }, { startDate: 'x' }, { endDate: 'x' }, { sortBy: 'x' }, { sortBy: 'attendee' }, { sortBy: 'score', sortOrder: 'x' }]) {
    await assert.rejects(ask(query), { statusCode: 400 }, JSON.stringify(query));
  }
  for (const query of [{ groupBy: 'x' }, { groupBy: 'toString' }, { groupBy: ['courses', 'roles'] }, { courses: 'x' }]) {
    await assert.rejects(summary(query), { statusCode: 400 }, JSON.stringify(query));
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

test('with several current scores the newest is shown; a score of 0 is a score', async () => {
  const query = { assessments: '1761', status: 'Scheduled' };
  for (const turned of [false, true]) {
    const rows = records();
    link(rows, 'participant_assessment_scores', 1767, { attemptNumber: 3, scorePercentage: 0, assessmentDate: at(9, '10') });
    link(rows, 'participant_assessment_scores', 1768, { attemptNumber: 4, scorePercentage: 80, assessmentDate: at(8, '10') });
    if (turned) rows.participant_assessment_scores.reverse();
    const [record] = (await ask(query, rows)).data;
    assert.deepEqual([record.score, record.assessmentAttempts, record.assessmentDate], [0, 3, '2027-01-09']);
    assert.equal((await summary(query, rows)).totals.averageScore, 0);
  }
  // On the same moment the one that was stored last
  const rows = records();
  link(rows, 'participant_assessment_scores', 1767, { attemptNumber: 3, scorePercentage: 7 });
  rows.participant_assessment_scores.reverse();
  assert.equal((await ask(query, rows)).data[0].score, 7);
});

/** Records that differ in every column */
function varied() {
  const rows = records();
  Object.assign(rows.participants.find(({ id }) => id === 'own-person'), { tag: 'b', externalId: '10' });
  Object.assign(rows.participants.find(({ id }) => id === 'own-person-3'), { tag: 'A', externalId: '9' });
  rows.courses.find(({ id }) => id === 1703).version = '2.0';
  rows.events.find(({ id }) => id === 1952).end = at(5, '20');
  link(rows, 'participant_assessment_scores', 1767, { participantId: 1402, attemptNumber: 3, scorePercentage: 100 });
  return rows;
}

test('a report is sorted over all its records, page by page; what is blank comes last either way', async () => {
  const everything = (await ask({ assessments: '1761' }, varied())).data;
  for (const { key: sortBy } of COLUMNS) {
    for (const sortOrder of ['asc', 'desc']) {
      const seen = [];
      for (const page of [1, 2, 3, 4]) seen.push(...(await ask({ assessments: '1761', sortBy, sortOrder, page, limit: 2 }, varied())).data);
      assert.deepEqual(seen.map(({ id }) => id), sortRecords(everything, sortBy, sortOrder).map(({ id }) => id), `${sortBy} ${sortOrder}`);
      const blank = seen.map((record) => record[sortBy] === null);
      assert.deepEqual(blank, [...blank].sort(), `${sortBy} ${sortOrder}: blank last`);
    }
  }
  const order = async (sortBy, sortOrder) => (await ask({ sortBy, sortOrder, assessments: '1761' }, varied())).data.map((record) => record[sortBy]);
  assert.deepEqual(await order('participantExternalId', 'asc'), ['9', '10', '10', '10', null, null], 'numbers by their value');
  assert.deepEqual(await order('participantTag', 'desc'), ['b', 'b', 'b', 'A', null, null], 'whatever the capitals');
  assert.deepEqual((await order('score', 'desc')).slice(0, 4), [100, 100, 50, 50]);
  assert.deepEqual(await order('completionDate'), ['2027-01-06', '2027-01-05', '2027-01-05', null, null, null], 'down when it is not said');
});

test('the totals are of every record that matches, whatever page is shown', async () => {
  const { totals, groups } = await summary({ assessments: '1761', page: '2', limit: '1' }, varied());
  assert.deepEqual(groups, []);
  const all = (await ask({ assessments: '1761' }, varied())).data;
  const minutes = all.reduce((sum, { duration }) => sum + (duration ?? 0), 0);
  assert.ok(minutes > 0);
  assert.deepEqual(totals, { totalRecords: 6, totalDuration: minutes, averageScore: 70, uniqueParticipants: 3, uniqueCompanies: 2, uniqueCourses: 2 });
  assert.deepEqual((await summary({ projectId: '1302' })).totals, { totalRecords: 1, totalDuration: 120, averageScore: null, uniqueParticipants: 1, uniqueCompanies: 1, uniqueCourses: 1 });
  assert.deepEqual((await summary({ status: 'Nonsense' })).totals, { totalRecords: 0, totalDuration: 0, averageScore: null, uniqueParticipants: 0, uniqueCompanies: 0, uniqueCourses: 0 });
});

test('the groups hold every record once, and say how much there is of the rest', async () => {
  for (const [groupBy, column] of Object.entries(COLUMN_OF_GROUP)) {
    const all = (await ask({ assessments: '1761' }, varied())).data;
    const { groups } = await summary({ assessments: '1761', groupBy }, varied());
    const names = groups.map((group) => group[column]);
    assert.deepEqual([...names].sort(), [...new Set(all.map((record) => record[column]))].sort(), groupBy);
    for (const group of groups) {
      const own = all.filter((record) => record[column] === group[column]);
      const scores = own.map(({ score }) => score).filter((score) => score !== null);
      assert.deepEqual([group.recordCount, group.duration, group.score, group.isGroupRow], [
        own.length, own.reduce((sum, { duration }) => sum + (duration ?? 0), 0),
        scores.length ? Math.round(scores.reduce((a, b) => a + b) / scores.length) : null, true
      ], `${groupBy}: ${group[column]}`);
    }
    assert.equal(getColumnOrder(groupBy)[0].key, column);
    assert.deepEqual(getColumnOrder(groupBy).map(({ key }) => key).sort(), COLUMNS.map(({ key }) => key).sort());
  }
  const [first, second] = (await summary({ groupBy: 'courses' })).groups;
  assert.deepEqual([first.courseName, first.participantName, first.status, first.projectName, first.completionDate], ['Own course', '2 Participants', '4 Statuses', 'Own project', '5 Records']);
  assert.deepEqual([second.courseName, second.participantName, second.status, second.completionDate], ['Second course', 'Own person-3', 'Completed', '1 Record']);
  assert.deepEqual(getColumnOrder('none'), COLUMNS);
});

test('two people, projects or courses with one name are two', async () => {
  const rows = records();
  for (const person of rows.participants.filter(({ sub_organization: place }) => place < SHIFT)) Object.assign(person, { firstName: 'Sam', lastName: 'Same' });
  rows.projects.find(({ id }) => id === 1302).title = rows.projects.find(({ id }) => id === 1301).title;
  rows.courses.find(({ id }) => id === 1703).title = rows.courses.find(({ id }) => id === 1701).title;
  const { totals, groups: [completed] } = await summary({ groupBy: 'status' }, rows);
  assert.deepEqual([totals.uniqueParticipants, totals.uniqueCourses], [3, 2]);
  assert.deepEqual([completed.status, completed.participantName, completed.projectName, completed.courseName], ['Completed', '3 Participants', '2 Projects', '2 Courses']);
});

test('all records are read in parts, and none twice or left out', async () => {
  const rows = records();
  for (let i = 0; i < RECORDS_PER_PART; i += 1) rows.event_attendees.push({ ...rows.event_attendees.find(({ id }) => id === 1957), id: 100000 + i });
  store = createSchemaDb(rows);
  const { findMany } = store.db.event_attendees;
  const takes = [];
  store.db.event_attendees.findMany = async (args) => {
    takes.push(args.take);
    // The stand-in looks at every link of every row; what is asked for is what the real one gives
    const after = args.where.AND[1].id.gt;
    const wanted = rows.event_attendees.filter(({ id }) => id > after && (id < SHIFT || id >= 100000)).sort((a, b) => a.id - b.id).slice(0, args.take);
    return wanted.map(({ id, eventsId, enrolleeId, attendance_status, createdAt, lastUpdated }) => ({ id, eventsId, enrolleeId, attendance_status, createdAt, lastUpdated }));
  };
  assert.ok(findMany);
  const res = makeRes();
  await summaryRoute.GET({ query: { groupBy: 'status' }, orgContext: { subOrganizationIds: [1001, 1002] } }, res);
  const own = rows.event_attendees.filter(({ id }) => id < SHIFT || id >= 100000).length;
  assert.deepEqual([res.body.totals.totalRecords, takes], [own, [RECORDS_PER_PART, RECORDS_PER_PART]]);
  assert.equal(res.body.groups.reduce((sum, { recordCount }) => sum + recordCount, 0), own);
});

test('an export or a sheet that holds only the newest records says so', async () => {
  assert.deepEqual([describeRecords(100, 300), describeRecords(300, 300), describeRecords(1, 1), describeRecords(0, 0)], ['Newest 100 of 300 records', '300 records', '1 record', '0 records']);
  assert.deepEqual([isPartOf(100, 101), isPartOf(100, 100)], [true, false]);
  const { data } = await ask();
  const [first, second, ...rest] = toCSV(data, 300).split('\n');
  assert.equal(first, 'Newest 6 of 300 records');
  assert.equal(second, 'PARTICIPANT,COMPANY,ROLE,TRAINING RECIPIENT,PROJECT,COURSE,VERSION,TAG,EXTERNAL ID,DURATION (MIN),INSTRUCTOR,COMPLETION DATE,STATUS,SCORE,ATTEMPTS,ASSESSMENT DATE');
  assert.equal(rest.length, 6);
  assert.deepEqual([toCSV(data).split('\n').length, toCSV(data, 6).split('\n')[0]], [7, second]);
  const sheet = generateSignOffSheetData(data, 300);
  assert.deepEqual([sheet.note, sheet.courseName, sheet.participants.length], ['Newest 6 of 300 records', data[0].courseName, 6]);
  assert.deepEqual([generateSignOffSheetData(data).note, generateSignOffSheetData([])], [null, null]);
  assert.equal(generateSignOffSheetData([{ ...data[0], score: 0 }]).participants[0].score, 0);
});

test('a value of the export is text or a number, never a formula', async () => {
  const [record] = (await ask()).data;
  const exported = (change) => toCSV([{ ...record, ...change }]).split('\n').slice(1).join('\n');
  for (const [given, expected] of [
    ['=1+1', "'=1+1"], ['+1 555', "'+1 555"], ['-cmd', "'-cmd"], ['@sum', "'@sum"], ['\t=1', "'\t=1"], ['-5', '-5'], ['-5.25', '-5.25'], ['-5+1', "'-5+1"],
    ['a=b', 'a=b'], ['=a,"b"', '"\'=a,""b"""'], ['a,b', '"a,b"'], ['a\nb', '"a\nb"'], ['', ''], [null, '']
  ]) {
    assert.ok(exported({ participantName: given }).startsWith(`${expected},Second client,`), JSON.stringify(given));
    assert.ok(exported({ assessmentDate: given }).endsWith(`,${expected}`), JSON.stringify(given));
  }
  const cells = exported({ score: 0, duration: null }).split(',');
  assert.deepEqual([cells[9], cells[11], cells[13]], ['0', '2027-01-06', '0'], 'the day as the report shows it, and a score of 0');
  assert.equal(exported({ score: -3 }).split(',')[13], '-3');
});

// The page's requests, with a stand-in for the app's own axios
globalThis.reportServer = null;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => specifier === 'utils/axios'
  ? { url: 'data:text/javascript,export default { get: (...args) => globalThis.reportServer(...args) }', shortCircuit: true } : next(specifier, context);`)}`);
const { paramsOf, readAllRecords, reasonOf } = await import('../../src/sections/apps/project-manager/analytics/utils/reportRequests.js');

/** `sizes`: how many records there are at each request; the newest is number 1 */
function servedWith(...sizes) {
  const asked = [];
  globalThis.reportServer = async (path, { params }) => {
    const size = sizes[Math.min(asked.length, sizes.length - 1)];
    const numbers = Array.from({ length: size }, (_, i) => sizes[0] - size + i + 1);
    asked.push(params);
    const data = numbers.slice((params.page - 1) * params.limit, params.page * params.limit).map((id) => ({ id }));
    return { data: { success: true, data, pagination: { total: size } } };
  };
  return asked;
}

test('an export reads every record, page by page, and stops at its limit', async () => {
  for (const [size, max, pages] of [[0, 5000, 1], [1, 5000, 1], [MAX_RECORDS, 5000, 1], [MAX_RECORDS + 1, 5000, 2], [1700, 5000, 4], [1700, 1000, 2], [1700, 700, 2]]) {
    const asked = servedWith(size);
    const { records: all, total } = await readAllRecords({ courses: [1] }, max);
    assert.deepEqual([all.length, total, asked.length], [Math.min(size, max), size, pages], `${size}, at most ${max}`);
    assert.deepEqual(all.map(({ id }) => id), Array.from({ length: all.length }, (_, i) => i + 1));
    assert.deepEqual(asked[0], { courses: [1], page: 1, limit: MAX_RECORDS });
  }
});

test('records that come or go while an export is read: it is read again, and never with a gap', async () => {
  let asked = servedWith(1200, 1201);
  const { records: all, total } = await readAllRecords({}, 5000);
  assert.deepEqual([all.length, new Set(all.map(({ id }) => id)).size, total, asked.length], [1201, 1201, 1201, 5]);
  asked = servedWith(1200, 1201, 1202, 1203);
  await assert.rejects(readAllRecords({}, 5000), /Records were changed while the report was read/);
  assert.equal(asked.length, 4, 'twice, not for ever');
  // One fewer moves the others up: without a second look the 501st would be missing
  asked = servedWith(1200, 1199);
  assert.deepEqual([(await readAllRecords({}, 5000)).records.length, asked.length], [1199, 5]);
  // As many as before, but not the same: one came and one went, also in an export that stops at its limit
  let requests = 0;
  globalThis.reportServer = async (path, { params: { page, limit } }) => {
    requests += 1;
    const first = (page - 1) * limit + (requests === 1 ? 1 : 0);
    return { data: { success: true, data: Array.from({ length: limit }, (_, i) => ({ id: first + i })), pagination: { total: 9000 } } };
  };
  const limited = await readAllRecords({}, 1000);
  assert.deepEqual([limited.records.map(({ id }) => id), requests], [Array.from({ length: 1000 }, (_, i) => i), 4]);
  let page = 0;
  globalThis.reportServer = async () => ({ data: { success: true, data: [{ id: 'same' }], pagination: { total: 2 } }, page: page += 1 });
  await assert.rejects(readAllRecords({}, 5000), /Records were changed/);
  assert.equal(page, 4);
  globalThis.reportServer = async () => ({ data: { success: true, data: [], pagination: { total: 2 } } });
  await assert.rejects(readAllRecords({}, 5000), /Records were changed/);
});

test('only filters that are set are sent, and a failure has words', () => {
  assert.deepEqual(paramsOf({ courses: [], projects: [3], startDate: '', endDate: '2027-01-06' }), { projects: [3], endDate: '2027-01-06' });
  assert.deepEqual([reasonOf({ error: 'Said by the server' }), reasonOf(new Error('Said here')), reasonOf('Network error occurred'), reasonOf(undefined)],
    ['Said by the server', 'Said here', ...Array(2).fill('The report could not be read. Please try again.')]);
});
