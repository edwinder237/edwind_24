/**
 * The training report: one record for every person at every course event.
 *
 * The records are filtered in the database. A page of them is answered in full; the totals and groups
 * are made from all of them, part by part, by the same toRecord. An event belongs to the organization of its project. What an event or a person is linked to is
 * shown only when it is the organization's own (src/lib/prisma/tenancy.js).
 */

import { ValidationError } from '../errors/index.js';
import { withForeignParticipantsReduced } from '../participants/toolAccessScope.js';
import { ownContent, ownOrNull, toRecordId } from '../prisma/tenancy.js';
import { COLUMNS, COLUMN_OF_GROUP, MAX_RECORDS, RECORDS_ON_SCREEN, compareValues } from './reportRules.js';

/** How many are read at a time when all of them are needed */
export const RECORDS_PER_PART = 10000;

/** The report's word for each attendance; anything else is "Not Started" */
const STATUS_OF = Object.freeze({ present: 'Completed', late: 'Completed', absent: 'Not Completed', scheduled: 'Scheduled' });
const statusOf = (attendance) => (Object.hasOwn(STATUS_OF, attendance) ? STATUS_OF[attendance] : 'Not Started');

/** A filter from the address, which axios writes as `name[]`: its values, none when it is not given */
function valuesOf(query, name) {
  const given = query[name] || query[`${name}[]`] || [];
  return [given].flat().map(String).filter((value) => value.trim() !== '');
}

function idsOf(query, name) {
  return valuesOf(query, name).map((value) => {
    const id = toRecordId(value);
    if (id === null) throw new ValidationError(`Invalid ${name}`);
    return id;
  });
}

function dateOf(query, name) {
  if (!query[name]) return undefined;
  const date = new Date(query[name]);
  if (Number.isNaN(date.getTime())) throw new ValidationError(`Invalid ${name}`);
  return date;
}

const DAY = 24 * 60 * 60 * 1000;

/** The end of a filter. A day counts as a whole: the same day that the report prints, in UTC */
function untilOf(query) {
  const date = dateOf(query, 'endDate');
  if (!date) return undefined;
  return /^\d{4}-\d{2}-\d{2}$/.test(query.endDate) ? { lt: new Date(date.getTime() + DAY) } : { lte: date };
}

function oneOf(query, name, allowed) {
  if (!query[name]) return undefined;
  if (!allowed.includes(query[name])) throw new ValidationError(`Invalid ${name}`);
  return query[name];
}

function wholeNumberOf(query, name, fallback) {
  if (query[name] === undefined) return fallback;
  const number = toRecordId(query[name]);
  if (number === null) throw new ValidationError(`Invalid ${name}`);
  return number;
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
export function recordsWhere(query, subOrganizationIds) {
  const own = ownContent(subOrganizationIds);
  const projects = valuesOf(query, 'projects').length > 0 ? idsOf(query, 'projects') : idsOf(query, 'projectId');
  const courses = idsOf(query, 'courses');
  const instructors = idsOf(query, 'instructors');
  const topics = valuesOf(query, 'topics');
  const participants = valuesOf(query, 'participants');
  const statuses = valuesOf(query, 'status');
  const [from, until] = [dateOf(query, 'startDate'), untilOf(query)];
  // A company is a training recipient by another name: a person has to match both filters
  const clients = ['companies', 'trainingRecipients'].map((name) => valuesOf(query, name)).filter((names) => names.length > 0);

  return {
    event: {
      deletedAt: null, // the shared client adds this only to a query on the events themselves
      eventType: 'course',
      courseId: courses.length > 0 ? { in: courses } : { not: null },
      project: own,
      ...(projects.length > 0 && { projectId: { in: projects } }),
      // An own event can be linked to a course or an instructor of another organization: that is no way to find it
      ...(instructors.length > 0 && { event_instructors: { some: { instructorId: { in: instructors }, instructor: own } } }),
      ...((courses.length > 0 || topics.length > 0) && {
        course: { ...own, ...(topics.length > 0 && { course_topics: { some: { topic: { ...own, title: { in: topics } } } } }) }
      }),
      ...(from && { start: { gte: from } }),
      ...(until && { end: until })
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

const ENROLLEE = {
  id: true,
  participant: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      derpartement: true,
      externalId: true,
      tag: true,
      sub_organization: true,
      role: { select: { title: true, sub_organizationId: true } },
      training_recipient: { select: { name: true, sub_organizationId: true } }
    }
  }
};

const eventFields = (own) => ({
  id: true,
  title: true,
  start: true,
  end: true,
  courseId: true,
  projectId: true,
  project: { select: { title: true } },
  course: {
    select: {
      title: true,
      version: true,
      sub_organizationId: true,
      course_topics: { where: { topic: own }, select: { topic: { select: { title: true } } } }
    }
  },
  event_instructors: {
    where: { instructor: own },
    orderBy: { id: 'asc' },
    select: { instructorId: true, instructor: { select: { firstName: true, lastName: true, expertise: true } } }
  }
});

const dayOf = (date) => date?.toISOString().split('T')[0];

function assessmentOf(score) {
  return {
    assessmentId: score.courseAssessmentId,
    assessmentName: score.courseAssessment.title,
    score: score.scorePercentage,
    scoreEarned: score.scoreEarned,
    scoreMaximum: score.scoreMaximum,
    passed: score.passed,
    attemptNumber: score.attemptNumber,
    assessmentDate: dayOf(score.assessmentDate)
  };
}

function toRecord(attendee, event, { participant }, score, subOrganizationIds) {
  const course = ownOrNull(event.course, subOrganizationIds);
  const [lead] = event.event_instructors;
  const client = participant.training_recipient?.name || 'Unknown';
  const status = statusOf(attendee.attendance_status);
  const isCompleted = status === 'Completed';
  const assessment = score ? assessmentOf(score) : null;
  return {
    id: `${event.id}-${attendee.id}`,
    participantId: participant.id,
    participantName: `${participant.firstName} ${participant.lastName}`,
    participantEmail: participant.email,
    participantDepartment: participant.derpartement ?? null,
    participantCompany: client,
    participantRole: participant.role?.title || 'No Role',
    participantTrainingRecipient: client,
    courseId: course ? event.courseId : null,
    courseName: course?.title || event.title,
    courseVersion: course?.version || null,
    participantExternalId: participant.externalId || null,
    participantTag: participant.tag || null,
    courseTopics: course?.course_topics.map(({ topic }) => topic.title) ?? [],
    instructorId: lead?.instructorId ?? null,
    instructorName: lead ? `${lead.instructor.firstName} ${lead.instructor.lastName}` : 'No Instructor',
    instructorSpecialization: lead?.instructor.expertise ?? [],
    eventId: event.id,
    projectId: event.projectId,
    projectName: event.project?.title || `Project ${event.projectId}`,
    completionDate: isCompleted ? dayOf(event.end) : null,
    startedDate: dayOf(event.start),
    duration: isCompleted ? Math.round((event.end - event.start) / 60000) : null, // minutes
    status,
    attendanceStatus: attendee.attendance_status,
    score: assessment?.score ?? null,
    passed: assessment ? assessment.passed : isCompleted,
    assessmentAttempts: assessment?.attemptNumber || null,
    assessmentDate: assessment?.assessmentDate || null,
    certificateIssued: false,
    certificateUrl: null,
    createdAt: attendee.createdAt,
    updatedAt: attendee.lastUpdated,
    assessment
  };
}

/** Per enrolment: its current score for one assessment of the organization */
async function currentScores(db, enrolleeIds, { assessmentId, subOrganizationIds }) {
  if (assessmentId === undefined) return [];
  return db.participant_assessment_scores.findMany({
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

const noneYet = () => ({ events: new Map(), enrollees: new Map(), scores: new Map() });

/** Attendees with their records. What many of them share, their event and their person, is read once and kept in `known` */
async function withRecords(db, attendees, report, known = noneYet()) {
  const missing = (name, map) => [...new Set(attendees.map((attendee) => attendee[name]))].filter((id) => !map.has(id));
  const [eventIds, enrolleeIds] = [missing('eventsId', known.events), missing('enrolleeId', known.enrollees)];
  const { subOrganizationIds } = report;
  const [events, enrollees, scores] = await Promise.all([
    eventIds.length > 0 ? db.events.findMany({ where: { id: { in: eventIds } }, select: eventFields(ownContent(subOrganizationIds)) }) : [],
    enrolleeIds.length > 0 ? db.project_participants.findMany({ where: { id: { in: enrolleeIds } }, select: ENROLLEE }) : [],
    enrolleeIds.length > 0 ? currentScores(db, enrolleeIds, report) : []
  ]);
  for (const event of events) known.events.set(event.id, event);
  for (const enrollee of withForeignParticipantsReduced(enrollees, subOrganizationIds)) known.enrollees.set(enrollee.id, enrollee);
  for (const score of scores) known.scores.set(score.participantId, score);

  return attendees.flatMap((attendee) => {
    const [event, enrollee] = [known.events.get(attendee.eventsId), known.enrollees.get(attendee.enrolleeId)];
    if (!event || !enrollee) return []; // deleted between the two questions
    return [{ attendee, event, record: toRecord(attendee, event, enrollee, known.scores.get(enrollee.id), subOrganizationIds) }];
  });
}

/** What was asked, as every reader below needs it */
const reportOf = (query, subOrganizationIds) => ({
  subOrganizationIds,
  where: recordsWhere(query, subOrganizationIds),
  assessmentId: idsOf(query, 'assessments')[0] // several can be chosen; a record shows the first
});

/** All attendees of a report with their records, some thousands at a time */
async function* allInParts(db, report) {
  const known = noneYet();
  for (let last = 0, isMore = true; isMore;) {
    const part = await db.event_attendees.findMany({
      where: { AND: [report.where, { id: { gt: last } }] },
      select: ATTENDEE,
      orderBy: { id: 'asc' },
      take: RECORDS_PER_PART
    });
    yield await withRecords(db, part, report, known);
    isMore = part.length === RECORDS_PER_PART;
    last = part.at(-1)?.id;
  }
}

/** One page of the attendees by a column. Several columns are made here and not stored, so all are read to sort them */
async function sortedPage(db, report, { sortBy, sortOrder, skip, limit }) {
  const all = [];
  for await (const part of allInParts(db, report)) {
    for (const { attendee, event, record } of part) all.push({ id: attendee.id, eventId: event.id, start: event.start, value: record[sortBy] });
  }
  all.sort((a, b) => compareValues(a.value, b.value, sortOrder) || b.start - a.start || b.eventId - a.eventId || a.id - b.id);
  const ids = all.slice(skip, skip + limit).map(({ id }) => id);
  const found = await db.event_attendees.findMany({ where: { id: { in: ids } }, select: ATTENDEE });
  const byId = new Map(found.map((attendee) => [attendee.id, attendee]));
  return { total: all.length, attendees: ids.map((id) => byId.get(id)).filter(Boolean) };
}

/** One page of the attendees, the newest events first */
async function newestPage(db, { where }, { skip, limit }) {
  const total = await db.event_attendees.count({ where });
  if (skip >= total) return { total, attendees: [] };
  const attendees = await db.event_attendees.findMany({
    where,
    select: ATTENDEE,
    // Many events start at the same time: the ids keep every record on one page
    orderBy: [{ event: { start: 'desc' } }, { eventsId: 'desc' }, { id: 'asc' }],
    skip,
    take: limit
  });
  return { total, attendees };
}

/**
 * One page of a report and how many records there are in all. The newest events come first, unless `sortBy` names a column.
 * @param {Object} db - Prisma client
 * @param {Object} query - The filters, `page`, `limit`, `sortBy` and `sortOrder`, as they come in the address
 * @param {number[]} subOrganizationIds - The caller's own
 */
export async function readTrainingRecords(db, query, subOrganizationIds) {
  const report = reportOf(query, subOrganizationIds);
  const page = wholeNumberOf(query, 'page', 1);
  const limit = Math.min(wholeNumberOf(query, 'limit', RECORDS_ON_SCREEN), MAX_RECORDS);
  const sortBy = oneOf(query, 'sortBy', COLUMNS.map(({ key }) => key));
  const sortOrder = oneOf(query, 'sortOrder', ['asc', 'desc']) ?? 'desc';
  const skip = (page - 1) * limit;

  const { total, attendees } = sortBy
    ? await sortedPage(db, report, { sortBy, sortOrder, skip, limit })
    : await newestPage(db, report, { skip, limit });
  const records = await withRecords(db, attendees, report);
  return { data: records.map(({ record }) => record), pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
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

function newTally() {
  const names = COUNTED.map(() => new Map());
  let [records, duration, scores, scored] = [0, 0, 0, 0];
  return {
    add(record) {
      records += 1;
      duration += record.duration ?? 0;
      if (record.score !== null) { scores += record.score; scored += 1; }
      COUNTED.forEach(([column, keyOf], i) => names[i].set(keyOf(record), record[column]));
    },
    result: () => ({ records, duration, score: scored > 0 ? Math.round(scores / scored) : null, names })
  };
}

/** The row of one group: the only one there is by its name, several as a number */
function groupRow(name, column, tally) {
  const { records, duration, score, names } = tally.result();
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

/**
 * The totals of a report and, with `groupBy`, its groups. Made from every record that matches the filters.
 * @param {Object} db - Prisma client
 * @param {Object} query - The filters and `groupBy`, as they come in the address
 * @param {number[]} subOrganizationIds - The caller's own
 */
export async function readTrainingSummary(db, query, subOrganizationIds) {
  const report = reportOf(query, subOrganizationIds);
  const column = COLUMN_OF_GROUP[oneOf(query, 'groupBy', Object.keys(COLUMN_OF_GROUP))];
  const [all, groups] = [newTally(), new Map()];
  for await (const part of allInParts(db, report)) {
    for (const { record } of part) {
      all.add(record);
      if (!column) continue;
      const name = record[column];
      if (!groups.has(name)) groups.set(name, newTally());
      groups.get(name).add(record);
    }
  }
  const { records, duration, score, names } = all.result();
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
    groups: [...groups].map(([name, tally]) => groupRow(name, column, tally)).sort((a, b) => compareValues(a[column], b[column], 'asc'))
  };
}
