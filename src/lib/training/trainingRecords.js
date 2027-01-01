/**
 * The training report: one record for every person at every course event.
 *
 * The records are filtered, counted and put in the order of their dates in the database. Several columns are made here
 * and not stored: to group a report or to sort it by one of them, four short fields of every record are read, and each
 * event and person once. That has a limit, MAX_COUNTED, and above it the answer says so in place of numbers.
 *
 * `db` is req.db, and it finds the records: attendees of events in the organization's own projects. What belongs to them
 * is then read by its id without that filter (`$raw`), and is shown only when it is the organization's own.
 */

import { day, id, key, listOf, number, oneOf, optional, text } from '../api/accepts.js';
import { ConflictError } from '../errors/index.js';
import { withForeignParticipantsReduced } from '../participants/toolAccessScope.js';
import { ownContent, ownOrNull } from '../prisma/tenancy.js';
import { projectClock } from '../projects/projectClock.js';
import { COLUMNS, COLUMN_OF_GROUP, MAX_COUNTED, MAX_RECORDS, RECORDS_ON_SCREEN, compareValues } from './reportRules.js';

/** How many events or people are read at a time */
export const READ_AT_A_TIME = 10000;

/** The report's word for each attendance; anything else is "Not Started" */
const STATUS_OF = Object.freeze({ present: 'Completed', late: 'Completed', absent: 'Not Completed', scheduled: 'Scheduled' });
const COMPLETED = Object.keys(STATUS_OF).filter((attendance) => STATUS_OF[attendance] === 'Completed');
const statusOf = (attendance) => (Object.hasOwn(STATUS_OF, attendance) ? STATUS_OF[attendance] : 'Not Started');

const several = (what, kind) => optional(listOf(what, kind, { max: 1000, inAddress: true }), { empty: [] });

/** A day, or a moment, kept as it was sent: a day begins at another moment in each time zone */
const endOfPeriod = (what) => {
  const kind = day(what, { anyYear: true });
  return optional({ ...kind, read: (value) => (kind.read(value), value) });
};

/** The filters of a report, as they come in the address (lib/api/accepts.js). Without any it is about everything */
export const REPORT_FILTERS = Object.freeze({
  projectId: optional(id('The project\'s number')),
  projects: several('The list of projects', id('a project\'s number')),
  courses: several('The list of courses', id('a course\'s number')),
  instructors: several('The list of instructors', id('an instructor\'s number')),
  assessments: several('The list of assessments', id('an assessment\'s number')),
  participants: several('The list of people', key('a person\'s number')),
  topics: several('The list of topics', text('a topic')),
  companies: several('The list of companies', text('a company')),
  trainingRecipients: several('The list of training recipients', text('a training recipient')),
  status: several('The list of statuses', oneOf('a status', [...new Set(Object.values(STATUS_OF)), 'Not Started'])),
  startDate: endOfPeriod('The start date'),
  endDate: endOfPeriod('The end date'),
});

/** Which records of it, and in which order */
export const REPORT_PAGE = Object.freeze({
  page: optional(number('The page', { min: 1, whole: true })),
  limit: optional(number('The number of records on a page', { min: 1, whole: true })),
  sortBy: optional(oneOf('The column to sort by', COLUMNS.map((column) => column.key))),
  sortOrder: optional(oneOf('The order', ['asc', 'desc'])),
});

export const REPORT_GROUPS = Object.freeze({ groupBy: optional(oneOf('The grouping', Object.keys(COLUMN_OF_GROUP))) });

const IS_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 24 * 60 * 60 * 1000;

/** The period of a report on one clock. A day is the one on that clock, and as the end it counts as a whole */
function periodOn(clock, query) {
  const [from, until] = ['startDate', 'endDate'].map((name) => query[name] && new Date(query[name]));
  const isDay = (name) => IS_DAY.test(query[name]);
  return {
    ...(from && { start: { gte: isDay('startDate') ? clock.toMoment(from) : from } }),
    ...(until && { end: isDay('endDate') ? { lt: clock.toMoment(new Date(until.getTime() + DAY)) } : { lte: until } })
  };
}

/**
 * The period of a report, as a `where` on its events. A day begins at another moment in each time zone, so the events
 * are asked for zone by zone: the ones that these projects have in their settings. Without a readable one it is UTC.
 */
async function periodWhere(db, query, ofProjects) {
  const inUtc = periodOn(projectClock(), query);
  if (Object.keys(inUtc).length === 0) return {};
  const settings = await db.project_settings.groupBy({ by: ['timezone'], where: ofProjects });
  const zones = settings.map(({ timezone }) => ({ timezone, clock: projectClock(timezone) })).filter(({ clock }) => clock.timeZone !== 'UTC');
  if (zones.length === 0) return inUtc;
  return {
    OR: [
      { project: { OR: [{ project_settings: null }, { project_settings: { timezone: { notIn: zones.map(({ timezone }) => timezone) } } }] }, ...inUtc },
      ...zones.map(({ timezone, clock }) => ({ project: { project_settings: { timezone } }, ...periodOn(clock, query) }))
    ]
  };
}

function statusWhere(statuses) {
  const known = Object.keys(STATUS_OF);
  const wanted = known.filter((attendance) => statuses.includes(STATUS_OF[attendance]));
  return {
    OR: [
      { attendance_status: { in: wanted } },
      ...(statuses.includes('Not Started') ? [{ attendance_status: { notIn: known } }] : [])
    ]
  };
}

/** The attendees that are the records of a report, as a Prisma `where` */
async function recordsWhere(db, query, subOrganizationIds) {
  const own = ownContent(subOrganizationIds);
  const projects = query.projects?.length > 0 ? query.projects : [query.projectId].filter(Boolean);
  const { courses = [], instructors = [], topics = [], participants = [], status: statuses = [] } = query;
  // A company is a training recipient by another name: a person has to match both filters
  const clients = [query.companies, query.trainingRecipients].filter((names) => names?.length > 0);

  const period = await periodWhere(db, query, projects.length > 0 ? { projectId: { in: projects } } : {});

  return {
    event: {
      deletedAt: null, // the shared client adds this only to a query on the events themselves
      eventType: 'course',
      courseId: courses.length > 0 ? { in: courses } : { not: null },
      ...(projects.length > 0 && { projectId: { in: projects } }),
      // An own event can be linked to a course or an instructor of another organization: that is no way to find it
      ...(instructors.length > 0 && { event_instructors: { some: { instructorId: { in: instructors }, instructor: own } } }),
      ...((courses.length > 0 || topics.length > 0) && {
        course: { ...own, ...(topics.length > 0 && { course_topics: { some: { topic: { ...own, title: { in: topics } } } } }) }
      }),
      ...period
    },
    AND: [
      ...(participants.length > 0 ? [{ enrollee: { participantId: { in: participants } } }] : []),
      ...clients.map((names) => ({
        enrollee: { participant: { sub_organization: { in: subOrganizationIds }, training_recipient: { ...own, name: { in: names } } } }
      })),
      ...(statuses.length > 0 ? [statusWhere(statuses)] : [])
    ]
  };
}

const ATTENDEE = { id: true, eventsId: true, enrolleeId: true, attendance_status: true, createdAt: true, lastUpdated: true };
/** Of every record, when all are needed */
const SHORT = { id: true, eventsId: true, enrolleeId: true, attendance_status: true };

// The `short` fields are those that a group or a sorted column can show
const personFields = ({ isShort }) => ({
  id: true,
  firstName: true,
  lastName: true,
  externalId: true,
  tag: true,
  sub_organization: true,
  role: { select: { title: true, sub_organizationId: true } },
  training_recipient: { select: { name: true, sub_organizationId: true } },
  ...(!isShort && { derpartement: true })
});

const eventFields = (own, { isShort }) => ({
  id: true,
  title: true,
  start: true,
  end: true,
  courseId: true,
  projectId: true,
  project: { select: { title: true, ...(!isShort && { project_settings: { select: { timezone: true } } }) } },
  course: {
    select: {
      title: true,
      version: true,
      sub_organizationId: true,
      ...(!isShort && { course_topics: { where: { topic: own }, select: { topic: { select: { title: true } } } } })
    }
  },
  event_instructors: {
    where: { instructor: own },
    orderBy: { id: 'asc' },
    select: { instructorId: true, instructor: { select: { firstName: true, lastName: true, ...(!isShort && { expertise: true }) } } }
  }
});

/** The day of a score. It is saved as a day, without a time */
const savedDay = (date) => date?.toISOString().split('T')[0];

function assessmentOf(score) {
  return {
    assessmentId: score.courseAssessmentId,
    assessmentName: score.courseAssessment.title,
    score: score.scorePercentage,
    scoreEarned: score.scoreEarned,
    scoreMaximum: score.scoreMaximum,
    passed: score.passed,
    attemptNumber: score.attemptNumber,
    assessmentDate: savedDay(score.assessmentDate)
  };
}

/** What a record says of its event */
function ofEvent(event) {
  const { course, event_instructors: [lead] } = event;
  return {
    courseId: course ? event.courseId : null,
    courseName: course?.title || event.title,
    courseVersion: course?.version || null,
    courseTopics: course?.course_topics?.map(({ topic }) => topic.title) ?? [],
    instructorId: lead?.instructorId ?? null,
    instructorName: lead ? `${lead.instructor.firstName} ${lead.instructor.lastName}` : 'No Instructor',
    instructorSpecialization: lead?.instructor.expertise ?? [],
    eventId: event.id,
    projectId: event.projectId,
    projectName: event.project?.title || `Project ${event.projectId}`
  };
}

/** What a record says of its person */
function ofPerson({ participant }) {
  const client = participant.training_recipient?.name || 'Unknown';
  return {
    participantId: participant.id,
    participantName: `${participant.firstName} ${participant.lastName}`,
    participantDepartment: participant.derpartement ?? null,
    participantCompany: client,
    participantRole: participant.role?.title || 'No Role',
    participantTrainingRecipient: client,
    participantExternalId: participant.externalId || null,
    participantTag: participant.tag || null
  };
}

/** What a record says of how the event went for the person */
function ofAttendance(attendance, event) {
  const status = statusOf(attendance);
  const isCompleted = status === 'Completed';
  return {
    status,
    duration: isCompleted ? Math.round((event.end - event.start) / 60000) : null // minutes
  };
}

/** What a record says of the score */
function ofScore(score) {
  const assessment = score ? assessmentOf(score) : null;
  return {
    score: assessment?.score ?? null,
    assessmentAttempts: assessment?.attemptNumber || null,
    assessmentDate: assessment?.assessmentDate || null,
    assessment
  };
}

function toRecord(attendee, event, enrollee, score) {
  const attendance = ofAttendance(attendee.attendance_status, event);
  const clock = projectClock(event.project?.project_settings?.timezone); // the days are the project's
  return {
    id: `${event.id}-${attendee.id}`,
    ...ofPerson(enrollee),
    ...ofEvent(event),
    startedDate: clock.dayOf(event.start),
    ...attendance,
    completionDate: attendance.status === 'Completed' ? clock.dayOf(event.end) : null,
    ...ofScore(score),
    attendanceStatus: attendee.attendance_status,
    passed: score ? score.passed : attendance.status === 'Completed',
    certificateIssued: false,
    certificateUrl: null,
    createdAt: attendee.createdAt,
    updatedAt: attendee.lastUpdated
  };
}

/** Per enrolment: its current score for one assessment of the organization. Without req.db's filter, as the enrolments */
function currentScores(db, enrolleeIds, { assessmentId, subOrganizationIds }) {
  return db.$raw.participant_assessment_scores.findMany({
    where: {
      participantId: { in: enrolleeIds },
      courseAssessmentId: assessmentId,
      courseAssessment: { course: ownContent(subOrganizationIds) },
      isCurrent: true
    },
    include: { courseAssessment: { select: { title: true } } },
    orderBy: [{ assessmentDate: 'asc' }, { id: 'asc' }] // when somebody has several, the newest is shown
  });
}

/** Reads the rows of these ids, some thousands at a time */
async function readById(ids, read) {
  const unique = [...new Set(ids)];
  const parts = Array.from({ length: Math.ceil(unique.length / READ_AT_A_TIME) }, (_, i) => unique.slice(i * READ_AT_A_TIME, (i + 1) * READ_AT_A_TIME));
  return (await Promise.all(parts.map(read))).flat();
}

/**
 * The events of attendees, with what is the organization's own of their links. Not through req.db: the attendees were
 * found through it, and with its condition next to thousands of ids PostgreSQL can compare every event with every id.
 */
async function readEvents(db, ids, { subOrganizationIds }, how = { isShort: true }) {
  const events = await readById(ids, (part) => db.$raw.events.findMany({ where: { id: { in: part } }, select: eventFields(ownContent(subOrganizationIds), how) }));
  return new Map(events.map((event) => [event.id, { ...event, course: ownOrNull(event.course, subOrganizationIds) }]));
}

/**
 * Enrolments with their person. Somebody can be enrolled in many projects, and is read once: with the first of them, not
 * on their own, because the client leaves out deleted people then, and their records count. Not through req.db: the ids
 * are those of people at own events, and an enrolment in another organization's project is a record too.
 */
async function readEnrollees(db, ids, { subOrganizationIds }, how = { isShort: true }) {
  const enrollees = await readById(ids, (part) => db.$raw.project_participants.findMany({ where: { id: { in: part } }, select: { id: true, participantId: true } }));
  const firsts = new Map(enrollees.map(({ id, participantId }) => [participantId, id]));
  const people = new Map((await readById([...firsts.values()], (part) => db.$raw.project_participants.findMany({ where: { id: { in: part } }, select: { participantId: true, participant: { select: personFields(how) } } })))
    .map(({ participantId, participant }) => [participantId, participant]));
  const found = enrollees.filter(({ participantId }) => people.has(participantId)).map(({ id, participantId }) => ({ id, participant: people.get(participantId) }));
  return new Map(withForeignParticipantsReduced(found, subOrganizationIds).map((enrollee) => [enrollee.id, enrollee]));
}

const readScores = async (db, ids, report) =>
  new Map(report.assessmentId === undefined ? [] : (await readById(ids, (part) => currentScores(db, part, report))).map((score) => [score.participantId, score]));

/** The records of a page of attendees, in full */
async function recordsOf(db, attendees, report) {
  const [eventIds, enrolleeIds] = [attendees.map(({ eventsId }) => eventsId), attendees.map(({ enrolleeId }) => enrolleeId)];
  const [events, enrollees, scores] = await Promise.all([
    readEvents(db, eventIds, report, { isShort: false }), readEnrollees(db, enrolleeIds, report, { isShort: false }), readScores(db, enrolleeIds, report)
  ]);
  return attendees.flatMap((attendee) => {
    const [event, enrollee] = [events.get(attendee.eventsId), enrollees.get(attendee.enrolleeId)];
    if (!event || !enrollee) return []; // deleted between the two questions
    return [toRecord(attendee, event, enrollee, scores.get(enrollee.id))];
  });
}

/** What was asked, as every reader below needs it */
const reportOf = async (db, query, subOrganizationIds) => ({
  subOrganizationIds,
  where: await recordsWhere(db, query, subOrganizationIds),
  assessmentId: query.assessments?.[0] // several can be chosen; a record shows the first
});

// Many events start at the same time: the ids keep every record on one page
const NEWEST_FIRST = [{ event: { start: 'desc' } }, { eventsId: 'desc' }, { id: 'asc' }];

/** Where a column gets its value from: what has to be read for it, by which id of an attendee, and what makes it */
const FROM_PERSON = [readEnrollees, 'enrolleeId', (enrollee) => ofPerson(enrollee)];
const FROM_EVENT = [readEvents, 'eventsId', (event) => ofEvent(event)];
const FROM_SCORE = [readScores, 'enrolleeId', (score) => ofScore(score)];
const SOURCE_OF = Object.freeze({
  participantName: FROM_PERSON, participantCompany: FROM_PERSON, participantRole: FROM_PERSON, participantTrainingRecipient: FROM_PERSON,
  participantTag: FROM_PERSON, participantExternalId: FROM_PERSON,
  projectName: FROM_EVENT, courseName: FROM_EVENT, courseVersion: FROM_EVENT, instructorName: FROM_EVENT,
  score: FROM_SCORE, assessmentAttempts: FROM_SCORE, assessmentDate: FROM_SCORE
});

/** For each attendee its value of one column */
async function valuesOfColumn(db, report, attendees, column) {
  if (column === 'status') return attendees.map(({ attendance_status: attendance }) => statusOf(attendance));
  if (column === 'duration') {
    const events = await readEvents(db, attendees.map(({ eventsId }) => eventsId), report);
    return attendees.map(({ eventsId, attendance_status: attendance }) => (events.has(eventsId) ? ofAttendance(attendance, events.get(eventsId)).duration : null));
  }
  const [read, idName, make] = SOURCE_OF[column];
  const found = await read(db, attendees.map((attendee) => attendee[idName]), report);
  const values = new Map([...found].map(([id, row]) => [id, make(row, report)[column]]));
  return attendees.map((attendee) => values.get(attendee[idName]) ?? null);
}

/** One page of the attendees by a column that is made here: all are put in its order. Those with the same value stay the newest first */
async function sortedPage(db, report, { sortBy, sortOrder, skip, limit }) {
  const total = await db.event_attendees.count({ where: report.where });
  if (total > MAX_COUNTED) return { total, attendees: [], tooMany: true };
  if (skip >= total) return { total, attendees: [] };
  const all = await db.event_attendees.findMany({ where: report.where, select: SHORT, orderBy: NEWEST_FIRST });
  const values = await valuesOfColumn(db, report, all, sortBy);
  const byValue = new Map();
  all.forEach(({ id }, i) => { if (byValue.has(values[i])) byValue.get(values[i]).push(id); else byValue.set(values[i], [id]); });
  const ids = [...byValue.keys()].sort((a, b) => compareValues(a, b, sortOrder)).flatMap((value) => byValue.get(value)).slice(skip, skip + limit);
  const found = await db.event_attendees.findMany({ where: { id: { in: ids } }, select: ATTENDEE });
  const byId = new Map(found.map((attendee) => [attendee.id, attendee]));
  return { total: all.length, attendees: ids.map((id) => byId.get(id)).filter(Boolean) };
}

/** One page of the attendees by the date they completed the event. The others have none: they come last, the newest first */
async function pageByCompletion(db, { where }, { sortOrder, skip, limit }) {
  const [done, open] = [{ AND: [where, { attendance_status: { in: COMPLETED } }] }, { AND: [where, { attendance_status: { notIn: COMPLETED } }] }];
  const [completed, others] = await Promise.all([done, open].map((part) => db.event_attendees.count({ where: part })));
  const pageOf = (part, orderBy, from, take) => (take > 0 ? db.event_attendees.findMany({ where: part, select: ATTENDEE, orderBy, skip: from, take }) : []);
  const ofDone = Math.min(limit, Math.max(0, completed - skip));
  const from = Math.max(0, skip - completed);
  const pages = await Promise.all([
    pageOf(done, [{ event: { end: sortOrder } }, ...NEWEST_FIRST], skip, ofDone),
    pageOf(open, NEWEST_FIRST, from, Math.min(limit - ofDone, Math.max(0, others - from)))
  ]);
  return { total: completed + others, attendees: pages.flat() };
}

/** One page of the attendees, the newest events first */
async function newestPage(db, { where }, { skip, limit }) {
  const total = await db.event_attendees.count({ where });
  if (skip >= total) return { total, attendees: [] };
  const attendees = await db.event_attendees.findMany({
    where,
    select: ATTENDEE,
    orderBy: NEWEST_FIRST,
    skip,
    take: limit
  });
  return { total, attendees };
}

/**
 * One page of a report and how many records there are in all. The newest events come first, unless `sortBy` names a column.
 * By its date a report of any size is sorted. By another column it is up to MAX_COUNTED records: above that the
 * answer has no records and says `tooMany`.
 * @param {Object} db - req.db
 * @param {Object} query - What was read of REPORT_FILTERS and REPORT_PAGE
 * @param {number[]} subOrganizationIds - The caller's own
 */
export async function readTrainingRecords(db, query, subOrganizationIds) {
  const report = await reportOf(db, query, subOrganizationIds);
  const page = query.page ?? 1;
  const limit = Math.min(query.limit ?? RECORDS_ON_SCREEN, MAX_RECORDS);
  const { sortBy } = query;
  const sortOrder = query.sortOrder ?? 'desc';
  const skip = (page - 1) * limit;

  const readPage = !sortBy ? newestPage : sortBy === 'completionDate' ? pageByCompletion : sortedPage;
  const { total, attendees, tooMany } = await readPage(db, report, { sortBy, sortOrder, skip, limit });
  return {
    data: await recordsOf(db, attendees, report),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    ...(tooMany && { tooMany })
  };
}

/** What a group counts: the column, what tells two of them apart, and the word for several */
const COUNTED = Object.freeze([
  ['participantName', (record) => record.participantId, 'Participants'],
  ['participantCompany', (record) => record.participantCompany, 'Companies'],
  ['participantRole', (record) => record.participantRole, 'Roles'],
  ['participantTrainingRecipient', (record) => record.participantTrainingRecipient, 'Recipients'],
  ['projectName', (record) => record.projectId, 'Projects'],
  ['courseName', (record) => record.courseId ?? record.courseName, 'Courses'],
  ['instructorName', (record) => record.instructorId ?? record.instructorName, 'Instructors'],
  ['status', (record) => record.status, 'Statuses']
]);

const COUNTED_OF_EVENT = new Set(['projectName', 'courseName', 'instructorName']);

/** Counts records by their event and status, and by their person: what the totals need of them, whoever counted */
function newCounts() {
  const [events, people] = [new Map(), new Map()];
  return {
    events,
    people,
    addEvent(eventsId, attendance, count) {
      const status = statusOf(attendance);
      if (!events.has(eventsId)) events.set(eventsId, {});
      events.get(eventsId)[status] = (events.get(eventsId)[status] ?? 0) + count;
    },
    addPerson(enrolleeId, count) { people.set(enrolleeId, (people.get(enrolleeId) ?? 0) + count); }
  };
}

/** The numbers of some records, from their counts and what was read of the events and people */
function tallyOf(counts, facts) {
  const names = COUNTED.map(() => new Map());
  const note = (of, isWanted) => COUNTED.forEach(([column, keyOf], i) => { if (isWanted(column)) names[i].set(keyOf(of), of[column]); });
  let [records, duration, scores, scored] = [0, 0, 0, 0];
  for (const [id, byStatus] of counts.events) {
    const { minutes, record } = facts.events.get(id);
    note(record, (column) => COUNTED_OF_EVENT.has(column));
    for (const [status, count] of Object.entries(byStatus)) {
      records += count;
      if (status === 'Completed') duration += count * minutes;
      note({ status }, (column) => column === 'status');
    }
  }
  for (const [id, count] of counts.people) {
    const { score, record } = facts.people.get(id);
    note(record, (column) => column !== 'status' && !COUNTED_OF_EVENT.has(column));
    if (score !== null) { scores += count * score; scored += count; }
  }
  return { records, duration, score: scored > 0 ? Math.round(scores / scored) : null, names };
}

/** What the tallies need of every event and person. Null when one of them was deleted since the count */
async function factsFor(db, counts, report) {
  const [eventIds, enrolleeIds] = [[...counts.events.keys()], [...counts.people.keys()]];
  const [events, enrollees, scores] = await Promise.all([readEvents(db, eventIds, report), readEnrollees(db, enrolleeIds, report), readScores(db, enrolleeIds, report)]);
  if (events.size < eventIds.length || enrollees.size < enrolleeIds.length) return null;
  return {
    events: new Map([...events].map(([id, event]) => [id, { minutes: ofAttendance('present', event).duration, record: ofEvent(event) }])),
    people: new Map([...enrollees].map(([id, enrollee]) => [id, { score: ofScore(scores.get(id)).score, record: ofPerson(enrollee) }]))
  };
}

/** The row of one group: the only one there is by its name, several as a number */
function groupRow(name, column, tally) {
  const { records, duration, score, names } = tally;
  const shown = COUNTED.map(([key, , several], i) => [key, names[i].size === 1 ? [...names[i].values()][0] : `${names[i].size} ${several}`]);
  return {
    id: `group-${name}`,
    isGroupRow: true,
    recordCount: records,
    completionDate: `${records} ${records === 1 ? 'Record' : 'Records'}`,
    duration,
    score,
    ...Object.fromEntries(shown),
    [column]: name
  };
}

/** The counts of all records, made by the database, both at the same moment */
async function countAll(db, { where }) {
  const all = newCounts();
  const [byEvent, byPerson] = await db.$transaction([
    db.event_attendees.groupBy({ by: ['eventsId', 'attendance_status'], where, _count: { _all: true } }),
    db.event_attendees.groupBy({ by: ['enrolleeId'], where, _count: { _all: true } })
  ], { isolationLevel: 'RepeatableRead' });
  for (const { eventsId, attendance_status: attendance, _count } of byEvent) all.addEvent(eventsId, attendance, _count._all);
  for (const { enrolleeId, _count } of byPerson) all.addPerson(enrolleeId, _count._all);
  return all;
}

function countEach(attendees) {
  const counts = newCounts();
  for (const { eventsId, enrolleeId, attendance_status: attendance } of attendees) {
    counts.addEvent(eventsId, attendance, 1);
    counts.addPerson(enrolleeId, 1);
  }
  return counts;
}

/** The attendees of each group, by its name */
function groupsOf(attendees, column, facts) {
  const nameOf = column === 'status' ? ({ attendance_status: attendance }) => statusOf(attendance)
    : COUNTED_OF_EVENT.has(column) ? ({ eventsId }) => facts.events.get(eventsId).record[column]
      : ({ enrolleeId }) => facts.people.get(enrolleeId).record[column];
  const groups = new Map();
  for (const attendee of attendees) {
    const name = nameOf(attendee);
    if (groups.has(name)) groups.get(name).push(attendee); else groups.set(name, [attendee]);
  }
  return groups;
}

/**
 * The totals of a report and, with `groupBy`, its groups. Made from every record that matches the filters. Above
 * MAX_COUNTED records there are none: the answer says `tooMany`, and how many records there are.
 * @param {Object} db - req.db
 * @param {Object} query - What was read of REPORT_FILTERS and REPORT_GROUPS
 * @param {number[]} subOrganizationIds - The caller's own
 */
export async function readTrainingSummary(db, query, subOrganizationIds) {
  const report = await reportOf(db, query, subOrganizationIds);
  const column = COLUMN_OF_GROUP[query.groupBy];
  const total = await db.event_attendees.count({ where: report.where });
  if (total > MAX_COUNTED) return { tooMany: true, totals: { totalRecords: total }, groups: [] };

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    // How many people a group has can't be counted by the database, which doesn't know the groups: for that all are read
    const attendees = column ? await db.event_attendees.findMany({ where: report.where, select: SHORT }) : null;
    const all = attendees ? countEach(attendees) : await countAll(db, report);
    const facts = await factsFor(db, all, report);
    if (!facts) continue; // something was deleted on the way: once more
    const { records, duration, score, names } = tallyOf(all, facts);
    const groups = attendees ? [...groupsOf(attendees, column, facts)] : [];
    const countOf = (key) => names[COUNTED.findIndex(([name]) => name === key)].size;
    return {
      totals: {
        totalRecords: records,
        totalDuration: duration,
        averageScore: score,
        uniqueParticipants: countOf('participantName'),
        uniqueCompanies: countOf('participantCompany'),
        uniqueCourses: countOf('courseName')
      },
      groups: groups.map(([name, own]) => groupRow(name, column, tallyOf(countEach(own), facts))).sort((a, b) => compareValues(a[column], b[column], 'asc'))
    };
  }
  throw new ConflictError('Records were changed while the report was read. Please try again.');
}
