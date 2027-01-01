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
const { COLUMNS, COLUMN_OF_GROUP, MAX_COUNTED, MAX_RECORDS, RECORDS_ON_SCREEN, TOO_MANY } = await import('../../src/lib/training/reportRules.js');
const { READ_AT_A_TIME } = await import('../../src/lib/training/trainingRecords.js');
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
  ['from a day', { startDate: '2027-01-06' }, ['1960-1969']],
  ['until a day, all of it', { endDate: '2027-01-06' }, ALL],
  ['until the day before', { endDate: '2027-01-05' }, ALL.slice(1)],
  ['until a moment', { endDate: '2027-01-06T10:59:59Z' }, ALL.slice(1)],
  ['one day', { startDate: '2027-01-06', endDate: '2027-01-06' }, ['1960-1969']],
  ['several filters together', { projects: '1301', status: 'Completed', participants: 'own-person-2' }, ['1951-1965']],
  ['an empty filter is no filter', { courses: '', 'topics[]': [], 'companies[]': '', projectId: '', startDate: '' }, ALL],
  ['everybody since ever', { startDate: '1900-01-01', participants: ['own-person', ''] }, ['1953-1968', '1952-1966', '1951-1957']]
]) {
  test(`filter: ${what}`, async () => {
    const { data, pagination } = await ask(query);
    assert.deepEqual([data.map(({ id }) => id), pagination.total], [expected, expected.length]);
  });
}

/** The day of a moment in a time zone, by the rules of this machine and not by the code under test */
const dayIn = (timeZone) => (moment) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(moment);
const PROJECT_ZONES = { 1301: 'America/Toronto', 1302: 'Pacific/Auckland', 1310: 'Europe/Paris', 1311: 'UTC', 1312: 'Mars/Base', 1313: null, 1314: 'America/Toronto' };
const zoneOf = (projectId) => (['Mars/Base', null].includes(PROJECT_ZONES[projectId]) ? 'UTC' : PROJECT_ZONES[projectId]);
/** One session of three hours after the other for four days, in a project of each of these zones. One project has no settings */
function aroundTheWorld() {
  const rows = records();
  rows.project_settings = rows.project_settings.filter(({ id }) => id > SHIFT);
  Object.keys(PROJECT_ZONES).map(Number).forEach((projectId, i) => {
    if (!rows.projects.some(({ id }) => id === projectId)) link(rows, 'projects', projectId, { title: `Project ${projectId}`, cuid: `p-${projectId}` });
    if (PROJECT_ZONES[projectId] !== null) rows.project_settings.push({ id: 9000 + i, projectId, timezone: PROJECT_ZONES[projectId], startDate: null, endDate: null });
    for (let n = 0; n < 32; n += 1) {
      const id = 10000 + i * 100 + n;
      const start = new Date(Date.UTC(2027, 0, 3, n * 3));
      link(rows, 'events', id, { projectId, start, end: new Date(start.getTime() + 3 * 60 * 60 * 1000) });
      link(rows, 'event_attendees', id, { eventsId: id, attendance_status: 'present' });
    }
  });
  rows.event_attendees = rows.event_attendees.filter(({ id }) => id >= 10000); // only these sessions
  return rows;
}

test('the days of a record are the days in its project\'s time zone', async () => {
  const { data } = await ask({ limit: '500' }, aroundTheWorld());
  assert.equal(data.length, 7 * 32);
  for (const { projectId, eventId, startedDate, completionDate } of data) {
    const { start, end } = store.tables.events.find(({ id }) => id === eventId);
    assert.deepEqual([startedDate, completionDate], [start, end].map(dayIn(zoneOf(projectId))), `${projectId} ${start.toISOString()}`);
  }
  const evening = data.find(({ projectId, eventId }) => projectId === 1301 && store.tables.events.find(({ id }) => id === eventId).start.toISOString() === '2027-01-05T00:00:00.000Z');
  assert.deepEqual([evening.startedDate, evening.completionDate], ['2027-01-04', '2027-01-04']); // 19:00 to 22:00 in Toronto
});

test('a period has the records of its days in each project\'s own time zone, and the totals count the same ones', async () => {
  for (const query of [{ startDate: '2027-01-04' }, { endDate: '2027-01-04' }, { startDate: '2027-01-04', endDate: '2027-01-04' }, { startDate: '2027-01-04', endDate: '2027-01-05', projects: ['1301', '1302', '1313'] }, { startDate: '2027-01-04', endDate: '2027-01-04', projectId: '1314' }, { endDate: '2027-01-04', sortBy: 'projectName' }]) {
    const rows = aroundTheWorld();
    const expected = rows.events.filter(({ id, projectId, start, end }) => {
      const day = dayIn(zoneOf(projectId));
      const projects = query.projects ?? [query.projectId ?? String(projectId)];
      return id >= 10000 && id < 20000 && projects.includes(String(projectId)) && (!query.startDate || day(start) >= query.startDate) && (!query.endDate || day(end) <= query.endDate);
    }).map(({ id }) => id).sort();
    const { data, pagination } = await ask({ ...query, limit: '500' }, rows);
    assert.ok(expected.length > 0);
    assert.deepEqual(data.map(({ eventId }) => eventId).sort(), expected, JSON.stringify(query));
    assert.equal(pagination.total, expected.length);
    assert.equal((await summary(query, aroundTheWorld())).totals.totalRecords, expected.length);
    assert.equal((await summary({ ...query, groupBy: 'projects' }, aroundTheWorld())).groups.reduce((sum, { recordCount }) => sum + recordCount, 0), expected.length);
  }
});

test('a period with a time is the same moment for every project', async () => {
  const query = { startDate: '2027-01-04T12:00:00Z', endDate: '2027-01-04T19:00:00Z', limit: '500' };
  const { data } = await ask(query, aroundTheWorld());
  for (const projectId of Object.keys(PROJECT_ZONES).map(Number)) {
    const starts = data.filter((record) => record.projectId === projectId).map(({ eventId }) => store.tables.events.find(({ id }) => id === eventId).start.toISOString());
    assert.deepEqual(starts.sort(), ['2027-01-04T12:00:00.000Z', '2027-01-04T15:00:00.000Z'], String(projectId));
  }
});

test('the time zones are asked for once and only for a period, and only those of the organization\'s projects', async () => {
  const zonesAsked = async (query) => {
    store = createSchemaDb(aroundTheWorld());
    const asked = [];
    const { groupBy } = store.db.project_settings;
    store.db.project_settings.groupBy = async (args) => { const found = await groupBy(args); asked.push(found.map(({ timezone }) => timezone).sort()); return found; };
    await route.GET({ query, orgContext: { subOrganizationIds: [1001, 1002] } }, makeRes());
    return asked;
  };
  assert.deepEqual(await zonesAsked({}), []);
  assert.deepEqual(await zonesAsked({ startDate: '2027-01-04' }), [['America/Toronto', 'Europe/Paris', 'Mars/Base', 'Pacific/Auckland', 'UTC']]);
  assert.deepEqual(await zonesAsked({ endDate: '2027-01-04', projects: ['1302', String(1301 + SHIFT)] }), [['Pacific/Auckland']]);
});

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
  assert.deepEqual((await ask({ page: String(2 ** 31 - 1) })).data, []);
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
  for (const query of [{ page: '0' }, { page: 'x' }, { limit: '-1' }, { projectId: '1301x' }, { courses: ['1701', 'x'] }, { assessments: 'x' }, { startDate: 'x' }, { endDate: 'x' }, { sortBy: 'x' }, { sortBy: 'attendee' }, { sortBy: 'score', sortOrder: 'x' }, { status: 'Nonsense' }, { participants: ['own-person', 'a b'] }, { endDate: '2027-02-30' }, { page: String(2 ** 31) }]) {
    await assert.rejects(ask(query), { statusCode: 400 }, JSON.stringify(query));
  }
  // A filter that is there twice isn't left out: the report would be about everything
  for (const query of [{ projects: '', 'projects[]': '1301' }, { 'projects[]': '1301', projects: '1301' }]) {
    for (const answer of [ask, summary]) await assert.rejects(answer(query), { statusCode: 400, message: /is there twice$/ }, JSON.stringify(query));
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
      // By date the database puts them in order, within a day by the hour they ended; else those with the same value stay the newest first
      const [byHour, others] = [['1960-1969', '1952-1966', '1951-1965'], ['1953-1968', '1952-1967', '1951-1957']];
      if (sortBy === 'completionDate') assert.deepEqual(seen.map(({ id }) => id), [...(sortOrder === 'desc' ? byHour : byHour.toReversed()), ...others]);
      else assert.deepEqual(seen.map(({ id }) => id), sortRecords(everything, sortBy, sortOrder).map(({ id }) => id), `${sortBy} ${sortOrder}`);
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

test('the order is the same however the records lie in the database', async () => {
  const rows = () => {
    const mine = varied();
    // Two people at each event, all done at the same hour of one day: only the start, the event and the record tell them apart
    for (const event of mine.events) event.end = new Date('2027-01-06T16:00:00.000Z');
    for (const attendee of mine.event_attendees.filter(({ id }) => id < SHIFT)) mine.event_attendees.push({ ...attendee, id: attendee.id + 40 });
    return mine;
  };
  const turned = () => { const mine = rows(); mine.event_attendees.reverse(); mine.events.reverse(); return mine; };
  for (const sortBy of [undefined, ...COLUMNS.map(({ key }) => key)]) {
    for (const sortOrder of ['asc', 'desc']) {
      const [one, other] = [await ask({ sortBy, sortOrder }, rows()), await ask({ sortBy, sortOrder }, turned())].map(({ data }) => data.map(({ id }) => id));
      assert.equal(one.length, 12);
      assert.deepEqual(other, one, `${sortBy} ${sortOrder}`);
    }
  }
});

test('the totals are of every record that matches, whatever page is shown', async () => {
  const { totals, groups } = await summary({ assessments: '1761', page: '2', limit: '1' }, varied());
  assert.deepEqual(groups, []);
  const all = (await ask({ assessments: '1761' }, varied())).data;
  const minutes = all.reduce((sum, { duration }) => sum + (duration ?? 0), 0);
  assert.ok(minutes > 0);
  assert.deepEqual(totals, { totalRecords: 6, totalDuration: minutes, averageScore: 70, uniqueParticipants: 3, uniqueCompanies: 2, uniqueCourses: 2 });
  // Two who completed one event of an hour: its time counts for each
  const both = records();
  both.event_attendees.find(({ id }) => id === 1957).attendance_status = 'late';
  const one = { projectId: '1301', instructors: '1501' };
  assert.deepEqual([(await summary(one, both)).totals.totalDuration, (await summary({ ...one, groupBy: 'projects' }, both)).groups[0].duration], [120, 120]);
  assert.deepEqual((await summary({ projectId: '1302' })).totals, { totalRecords: 1, totalDuration: 120, averageScore: null, uniqueParticipants: 1, uniqueCompanies: 1, uniqueCourses: 1 });
  assert.deepEqual((await summary({ topics: 'No such topic' })).totals, { totalRecords: 0, totalDuration: 0, averageScore: null, uniqueParticipants: 0, uniqueCompanies: 0, uniqueCourses: 0 });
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

/** Which questions about the attendees a request asks the database: [what, how many it takes, which fields it wants] */
async function questions(query, handler, rows = records()) {
  store = createSchemaDb(rows);
  const asked = [];
  const table = store.db.event_attendees;
  for (const what of ['findMany', 'groupBy', 'count']) {
    const real = table[what];
    table[what] = (args) => { asked.push([what, args.take ?? args.by?.join() ?? args.where.id?.in.length, Object.keys(args.select ?? {}).length]); return real(args); };
  }
  const res = makeRes();
  await handler.GET({ query, orgContext: { subOrganizationIds: [1001, 1002] } }, res);
  return { asked, body: res.body };
}

test('by date the database gives one page; the totals are counted there; only groups and other columns read all, in short', async () => {
  const page = { limit: '4' };
  const ofPage = async (query) => (await questions({ ...page, ...query }, route)).asked;
  assert.deepEqual(await ofPage({}), [['count', undefined, 0], ['findMany', 4, 6]]);
  assert.deepEqual(await ofPage({ sortBy: 'completionDate' }), [['count', undefined, 0], ['count', undefined, 0], ['findMany', 3, 6], ['findMany', 1, 6]]);
  assert.deepEqual(await ofPage({ sortBy: 'completionDate', page: '2' }), [['count', undefined, 0], ['count', undefined, 0], ['findMany', 2, 6]]);
  assert.deepEqual(await ofPage({ sortBy: 'completionDate', page: '3' }), [['count', undefined, 0], ['count', undefined, 0]]);
  assert.deepEqual(await ofPage({ sortBy: 'participantName' }), [['count', undefined, 0], ['findMany', undefined, 4], ['findMany', 4, 6]]);
  assert.deepEqual((await questions({}, summaryRoute)).asked, [['count', undefined, 0], ['groupBy', 'eventsId,attendance_status', 0], ['groupBy', 'enrolleeId', 0]]);
  assert.deepEqual((await questions({ groupBy: 'roles' }, summaryRoute)).asked, [['count', undefined, 0], ['findMany', undefined, 4]]);
});

test('above the limit there are no numbers, and the answer says so; by date the report goes on', async () => {
  const withCount = async (count, query, handler) => {
    store = createSchemaDb(records());
    const { count: real, findMany, groupBy } = store.db.event_attendees;
    let reads = 0;
    Object.assign(store.db.event_attendees, {
      count: async (args) => (JSON.stringify(args.where).includes('attendance_status') ? real(args) : count),
      findMany: (args) => { reads += 1; return findMany(args); },
      groupBy: (args) => { reads += 1; return groupBy(args); }
    });
    const res = makeRes();
    await handler.GET({ query, orgContext: { subOrganizationIds: [1001, 1002] } }, res);
    return { ...res.body, reads };
  };
  for (const query of [{}, { groupBy: 'courses' }]) {
    assert.deepEqual(await withCount(MAX_COUNTED + 1, query, summaryRoute), { success: true, tooMany: true, totals: { totalRecords: MAX_COUNTED + 1 }, groups: [], reads: 0 });
    const atLimit = await withCount(MAX_COUNTED, query, summaryRoute);
    assert.deepEqual([atLimit.tooMany, atLimit.totals.totalRecords], [undefined, 6]);
  }
  for (const { key: sortBy } of COLUMNS) {
    const { data, tooMany, pagination, reads } = await withCount(MAX_COUNTED + 1, { sortBy }, route);
    if (sortBy === 'completionDate') assert.deepEqual([data.length, tooMany], [6, undefined]);
    else assert.deepEqual([data, tooMany, pagination.total, reads], [[], true, MAX_COUNTED + 1, 0], sortBy);
    assert.equal((await withCount(MAX_COUNTED, { sortBy }, route)).data.length, 6, sortBy);
  }
  assert.match(TOO_MANY, /up to 100,000 records\. Choose a shorter period/);
});

test('something that is deleted while the totals are made: they are made once more, or not at all', async () => {
  for (const [groupBy, name] of [[undefined, 'groupBy'], ['courses', 'findMany']]) {
    for (const times of [1, 2]) {
      store = createSchemaDb(records());
      const { events, event_attendees: attendees } = store.db;
      const real = events.findMany;
      let left = times;
      events.findMany = async (args) => { const found = await real(args); if (left > 0) { left -= 1; return found.slice(1); } return found; };
      assert.ok(attendees[name]);
      const res = makeRes();
      const asked = summaryRoute.GET({ query: { groupBy }, orgContext: { subOrganizationIds: [1001, 1002] } }, res);
      if (times === 2) await assert.rejects(asked, { statusCode: 409, message: 'Records were changed while the report was read. Please try again.' });
      else { await asked; assert.equal(res.body.totals.totalRecords, 6); }
    }
  }
});

test('many events and people are read some thousands at a time, and none is left out', async () => {
  const rows = records();
  const many = READ_AT_A_TIME + 5;
  for (let i = 0; i < many; i += 1) rows.event_attendees.push({ ...rows.event_attendees.find(({ id }) => id === 1957), id: 100000 + i, enrolleeId: 100000 + i });
  store = createSchemaDb(rows);
  const mine = rows.event_attendees.filter(({ id }) => id < SHIFT);
  // The stand-in looks at every link of every row: what is asked for here is what the real one gives
  store.db.event_attendees.count = async () => mine.length;
  store.db.event_attendees.findMany = async () => mine;
  const parts = [];
  store.db.project_participants.findMany = async ({ where, select }) => {
    parts.push(where.id.in.length);
    return where.id.in.map((id) => ({ id, participantId: `p-${id}`, ...(select.participant && { participant: { id: `p-${id}`, firstName: 'F', lastName: String(id), sub_organization: 1001, role: null, training_recipient: null } }) }));
  };
  const res = makeRes();
  await summaryRoute.GET({ query: { groupBy: 'status' }, orgContext: { subOrganizationIds: [1001, 1002] } }, res);
  assert.deepEqual([res.body.totals.totalRecords, res.body.totals.uniqueParticipants], [mine.length, many + 3]);
  assert.deepEqual(parts, [READ_AT_A_TIME, 8, READ_AT_A_TIME, 8]);
  assert.equal(res.body.groups.reduce((sum, { recordCount }) => sum + recordCount, 0), mine.length);
});

test('no address of a person leaves the server with a report', async () => {
  assert.doesNotMatch(JSON.stringify([await ask(), await summary({ groupBy: 'courses' })]), /@|mail/i);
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
    ['=1+1', "'=1+1"], ['+1 555', "'+1 555"], ['-cmd', "'-cmd"], ['@sum', "'@sum"], ['\t=1', '"\'\t\'=1"'], ['-5', '-5'], ['-5.25', '-5.25'], ['-5+1', "'-5+1"],
    ['a=b', 'a=b'], ['=a,"b"', '"\'=a,""b"""'], ['a,b', '"a,b"'], ['a\nb', '"a\nb"'], ['', ''], [null, '']
  ]) {
    assert.ok(exported({ participantName: given }).startsWith(`${expected},Second client,`), JSON.stringify(given));
    assert.ok(exported({ assessmentDate: given }).endsWith(`,${expected}`), JSON.stringify(given));
  }
  // A program that starts a new cell at a ";" or a tab, as Excel in French does: a quote counts only where a cell starts
  const cellsAt = (separator, line) => line.match(new RegExp(`(?:^|${separator})(?:"(?:[^"]|"")*"|[^${separator}]*)`, 'g')).map((cell, i) => (i > 0 ? cell.slice(1) : cell).replace(/^"/, ''));
  for (const [given, expected] of [
    ['a;b', '"a;b"'], ['a\tb', '"a\tb"'], ['a;=1+1', '"a;\'=1+1"'], ['a\t=1+1', '"a\t\'=1+1"'], ['a; "@sum', '"a; ""\'@sum"'], ['=a;+b;-c', '"\'=a;\'+b;\'-c"'], ['a\n=1', '"a\n\'=1"']
  ]) {
    for (const column of ['participantName', 'courseName', 'assessmentDate']) {
      const line = exported({ [column]: given });
      assert.ok(line.includes(expected), `${column} ${JSON.stringify(given)}: ${line}`);
      for (const separator of [';', '\t']) for (const cell of cellsAt(separator, line)) assert.doesNotMatch(cell, /^\s*[=+\-@]/, `${column} ${JSON.stringify(given)}`);
    }
  }
  // A long run of what starts a new cell takes no longer than any other text
  for (const run of ['\n', '\t', ';', '\r\n', '; "']) {
    const long = run.repeat(200000);
    const begun = performance.now();
    assert.ok(exported({ participantName: `a${long}b` }).length > long.length);
    assert.ok(exported({ participantName: `a${long}=1` }).includes("'=1"));
    assert.ok(performance.now() - begun < 1000, `${JSON.stringify(run)}: ${performance.now() - begun} ms`);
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
