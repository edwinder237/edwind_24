/**
 * The training report: one record for every person at every course event.
 *
 * The records are filtered, sorted and counted in the database, and one page of them is read.
 * An event belongs to the organization of its project. What an event or a person is linked to is
 * shown only when it is the organization's own (src/lib/prisma/tenancy.js).
 */

import { ValidationError } from '../errors/index.js';
import { withForeignParticipantsReduced } from '../participants/toolAccessScope.js';
import { ownContent, ownOrNull, toRecordId } from '../prisma/tenancy.js';

/** Most records one request reads */
export const MAX_RECORDS = 100;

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
  const [from, until] = [dateOf(query, 'startDate'), dateOf(query, 'endDate')];
  // A company is a training recipient by another name: a person has to match both filters
  const clients = ['companies', 'trainingRecipients'].map((name) => valuesOf(query, name)).filter((names) => names.length > 0);

  return {
    event: {
      deletedAt: null, // the shared client adds this only to a query on the events themselves
      eventType: 'course',
      courseId: courses.length > 0 ? { in: courses } : { not: null },
      project: own,
      ...(projects.length > 0 && { projectId: { in: projects } }),
      ...(instructors.length > 0 && { event_instructors: { some: { instructorId: { in: instructors } } } }),
      ...(topics.length > 0 && { course: { ...own, course_topics: { some: { topic: { ...own, title: { in: topics } } } } } }),
      ...(from && { start: { gte: from } }),
      ...(until && { end: { lte: until } })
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

const recordFields = (own) => ({
  id: true,
  attendance_status: true,
  createdAt: true,
  lastUpdated: true,
  enrollee: {
    select: {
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
    }
  },
  event: {
    select: {
      id: true,
      title: true,
      description: true,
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
    }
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
    assessmentDate: dayOf(score.assessmentDate),
    feedback: score.feedback
  };
}

function toRecord({ event, enrollee: { participant }, ...attendee }, score, subOrganizationIds) {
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
    score: assessment?.score || null,
    passed: assessment ? assessment.passed : isCompleted,
    assessmentAttempts: assessment?.attemptNumber || null,
    assessmentDate: assessment?.assessmentDate || null,
    certificateIssued: false,
    certificateUrl: null,
    notes: event.description || null,
    createdAt: attendee.createdAt,
    updatedAt: attendee.lastUpdated,
    assessment
  };
}

/** Per enrolment: its current score for one assessment of the organization */
async function currentScores(db, attendees, assessmentId, subOrganizationIds) {
  if (assessmentId === undefined || attendees.length === 0) return new Map();
  const scores = await db.participant_assessment_scores.findMany({
    where: {
      participantId: { in: attendees.map(({ enrollee }) => enrollee.id) },
      courseAssessmentId: assessmentId,
      courseAssessment: { course: ownContent(subOrganizationIds) },
      isCurrent: true
    },
    include: { courseAssessment: { select: { title: true } } },
    orderBy: { assessmentDate: 'asc' } // when there are several, the newest stays
  });
  return new Map(scores.map((score) => [score.participantId, score]));
}

/**
 * One page of a report, the newest events first, and how many records there are in all.
 * @param {Object} db - Prisma client
 * @param {Object} query - The filters, `page` and `limit`, as they come in the address
 * @param {number[]} subOrganizationIds - The caller's own
 */
export async function readTrainingRecords(db, query, subOrganizationIds) {
  const where = recordsWhere(query, subOrganizationIds);
  // Several assessments can be chosen; a record shows the first
  const [assessmentId] = idsOf(query, 'assessments');
  const page = wholeNumberOf(query, 'page', 1);
  const limit = Math.min(wholeNumberOf(query, 'limit', MAX_RECORDS), MAX_RECORDS);

  const total = await db.event_attendees.count({ where });
  const skip = (page - 1) * limit;
  const attendees = skip < total
    ? await db.event_attendees.findMany({
      where,
      select: recordFields(ownContent(subOrganizationIds)),
      // Many events start at the same time: the ids keep every record on one page
      orderBy: [{ event: { start: 'desc' } }, { eventsId: 'desc' }, { id: 'asc' }],
      skip,
      take: limit
    })
    : [];
  const enrollees = withForeignParticipantsReduced(attendees.map(({ enrollee }) => enrollee), subOrganizationIds);
  const scores = await currentScores(db, attendees, assessmentId, subOrganizationIds);

  return {
    data: attendees.map((attendee, i) => toRecord({ ...attendee, enrollee: enrollees[i] }, scores.get(attendee.enrollee.id), subOrganizationIds)),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) }
  };
}
