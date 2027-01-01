/**
 * Guards for a record that a request names.
 *
 * A route that takes the id of a project, an event, a group, an enrolment, an assessment or a recorded score from the
 * request calls one of these FIRST and then works only with the record it gets back. They ask through req.db, so a
 * record of another organization is not found (404), exactly like one that does not exist.
 *
 *   const project = await requireProject(req, req.body.projectId);
 *   const events = await req.db.events.findMany({ where: { projectId: project.id } });
 */
import { NotFoundError, ValidationError } from '../errors/index.js';
import { toRecordId } from '../prisma/tenancy.js';

function idFrom(value, what) {
  const id = toRecordId(value);
  if (id === null) throw new ValidationError(`${what} ID is required`);
  return id;
}

/**
 * `select` and `include` are passed on; the where clause is never taken from the caller.
 * @param {Object} req
 * @param {string} model
 * @param {Object} where
 * @param {{ select?: Object, include?: Object }} [options]
 * @param {string} [notFound] - What the answer calls the record
 */
async function find(req, model, where, { select, include } = {}, notFound = 'Record') {
  if (!req?.db) throw new ValidationError('Organization context is required');
  const record = await req.db[model].findFirst({ where, ...(select && { select }), ...(include && { include }) });
  if (!record) throw new NotFoundError(`${notFound} not found`);
  return record;
}

/**
 * With `options.projectId`, the record must also be in that project
 * @param {{ projectId?: unknown }} [options]
 */
const inProject = ({ projectId } = {}) => (projectId !== undefined && projectId !== null ? { projectId: idFrom(projectId, 'Project') } : {});

/**
 * The project with this id.
 *
 * @param {Object} req
 * @param {unknown} projectId - From the request
 * @param {Object} [options] - { select, include }
 * @returns {Promise<Object>}
 * @throws {NotFoundError} When there is no such project in the caller's organization
 */
export const requireProject = async (req, projectId, options) => find(req, 'projects', { id: idFrom(projectId, 'Project') }, options, 'Project');

/** The event with this id. With `options.projectId`, it must also be in that project. */
export const requireEvent = async (req, eventId, options) => find(req, 'events', { id: idFrom(eventId, 'Event'), ...inProject(options) }, options, 'Event');

/** The group with this id. With `options.projectId`, it must also be in that project. */
export const requireGroup = async (req, groupId, options) => find(req, 'groups', { id: idFrom(groupId, 'Group'), ...inProject(options) }, options, 'Group');

/**
 * The enrolment (project participant) with this id. With `options.projectId`, it must also be in that project:
 * pass it whenever the route already knows which project it is working on.
 */
export const requireEnrollee = async (req, enrolleeId, options) => find(req, 'project_participants', { id: idFrom(enrolleeId, 'Participant'), ...inProject(options) }, options, 'Participant');

/** The assessment with this id. */
export const requireAssessment = async (req, assessmentId, options) => find(req, 'course_assessments', { id: idFrom(assessmentId, 'Assessment') }, options, 'Assessment');

/** The recorded score with this id, if both its enrolment and its assessment are the caller's. */
export const requireScore = async (req, scoreId, options) => find(req, 'participant_assessment_scores', { id: idFrom(scoreId, 'Score') }, options, 'Score record');

/**
 * The module with this id, if it is a module of the course the event delivers.
 * `event` is the record a call to requireEvent returned, with `courseId` selected.
 * Progress is recorded per event and module, so a module of any other course
 * (or any module, for an event with no course) is not found.
 */
export async function requireModuleOfEvent(req, event, moduleId, options) {
  const id = idFrom(moduleId, 'Module');
  const courseId = event ? toRecordId(event.courseId) : null;
  if (courseId === null) throw new NotFoundError('Module not found');
  return find(req, 'modules', { id, courseId }, options, 'Module');
}
