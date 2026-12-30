/**
 * Organization guards for routes.
 *
 * A route that takes the id of a project, an event, a group, an enrolment, an
 * assessment or a recorded score from the request calls one of these FIRST and
 * then works only with the record it gets back. Each guard looks the record up together with the
 * caller's organization, so a record of another organization is simply not
 * found (404), exactly like one that does not exist.
 *
 *   const project = await requireProject(req, req.body.projectId);
 *   const events = await prisma.events.findMany({ where: { projectId: project.id } });
 *
 * The rules themselves live in lib/prisma/tenancy.js. This file builds the guards on
 * whatever database client it is given, so unit tests can use a stand-in;
 * routes import the ready-made guards from orgGuards.js.
 */

import { NotFoundError, ValidationError } from '../errors/index.js';
import {
  readSubOrganizationIds,
  toRecordId,
  projectWhere,
  eventWhere,
  groupWhere,
  enrolleeWhere,
  assessmentWhere,
  scoreWhere,
  moduleOfCourseWhere
} from '../prisma/tenancy.js';

/**
 * Builds the guards on a database client.
 *
 * @param {Object} client - A Prisma client, or a stand-in with the same model methods
 */
export function createOrgGuards(client) {
  function callerSubOrganizationIds(req) {
    const ids = readSubOrganizationIds(req ? req.orgContext : null);
    if (!ids) {
      throw new ValidationError('Organization context is required');
    }
    return ids;
  }

  function idFrom(value, what) {
    const id = toRecordId(value);
    if (id === null) {
      throw new ValidationError(`${what} ID is required`);
    }
    return id;
  }

  // `select` and `include` are passed on; the where clause is never taken from the caller.
  function shape(options = {}) {
    const query = {};
    if (options.select) query.select = options.select;
    if (options.include) query.include = options.include;
    return query;
  }

  /**
   * The project with this id, if it belongs to the caller's organization.
   *
   * @param {Object} req - Request with req.orgContext
   * @param {unknown} projectId - From the request
   * @param {Object} [options] - { select, include }
   * @returns {Promise<Object>}
   * @throws {NotFoundError} When there is no such project in the caller's organization
   */
  async function requireProject(req, projectId, options) {
    const ids = callerSubOrganizationIds(req);
    const id = idFrom(projectId, 'Project');
    const project = await client.projects.findFirst({ where: projectWhere(id, ids), ...shape(options) });
    if (!project) {
      throw new NotFoundError('Project not found');
    }
    return project;
  }

  /**
   * The event with this id, if its project belongs to the caller's organization.
   * With `options.projectId`, the event must also be in that project.
   */
  async function requireEvent(req, eventId, options = {}) {
    const ids = callerSubOrganizationIds(req);
    const id = idFrom(eventId, 'Event');
    const where = eventWhere(id, ids);
    if (options.projectId !== undefined && options.projectId !== null) {
      where.projectId = idFrom(options.projectId, 'Project');
    }
    const event = await client.events.findFirst({ where, ...shape(options) });
    if (!event) {
      throw new NotFoundError('Event not found');
    }
    return event;
  }

  /**
   * The group with this id, if its project belongs to the caller's organization.
   * With `options.projectId`, the group must also be in that project.
   */
  async function requireGroup(req, groupId, options = {}) {
    const ids = callerSubOrganizationIds(req);
    const id = idFrom(groupId, 'Group');
    const where = groupWhere(id, ids);
    if (options.projectId !== undefined && options.projectId !== null) {
      where.projectId = idFrom(options.projectId, 'Project');
    }
    const group = await client.groups.findFirst({ where, ...shape(options) });
    if (!group) {
      throw new NotFoundError('Group not found');
    }
    return group;
  }

  /**
   * The enrolment (project participant) with this id, if its project belongs to the
   * caller's organization. With `options.projectId`, it must also be in that project:
   * pass it whenever the route already knows which project it is working on.
   */
  async function requireEnrollee(req, enrolleeId, options = {}) {
    const ids = callerSubOrganizationIds(req);
    const id = idFrom(enrolleeId, 'Participant');
    const projectId = options.projectId !== undefined && options.projectId !== null ? idFrom(options.projectId, 'Project') : null;
    const enrollee = await client.project_participants.findFirst({ where: enrolleeWhere(id, ids, projectId), ...shape(options) });
    if (!enrollee) {
      throw new NotFoundError('Participant not found');
    }
    return enrollee;
  }

  /**
   * The assessment with this id, if the course it belongs to is the caller's.
   */
  async function requireAssessment(req, assessmentId, options) {
    const ids = callerSubOrganizationIds(req);
    const id = idFrom(assessmentId, 'Assessment');
    const assessment = await client.course_assessments.findFirst({ where: assessmentWhere(id, ids), ...shape(options) });
    if (!assessment) {
      throw new NotFoundError('Assessment not found');
    }
    return assessment;
  }

  /**
   * The recorded score with this id, if both its enrolment's project and its assessment's
   * course are the caller's.
   */
  async function requireScore(req, scoreId, options) {
    const ids = callerSubOrganizationIds(req);
    const id = idFrom(scoreId, 'Score');
    const score = await client.participant_assessment_scores.findFirst({ where: scoreWhere(id, ids), ...shape(options) });
    if (!score) {
      throw new NotFoundError('Score record not found');
    }
    return score;
  }

  /**
   * The module with this id, if it is a module of the course the event delivers and that
   * course is the caller's.
   * `event` is the record a call to requireEvent returned, with `courseId` selected.
   * Progress is recorded per event and module, so a module of any other course
   * (or any module, for an event with no course) is not found.
   */
  async function requireModuleOfEvent(req, event, moduleId, options) {
    const ids = callerSubOrganizationIds(req);
    const id = idFrom(moduleId, 'Module');
    const courseId = event ? toRecordId(event.courseId) : null;
    const module = courseId === null ? null : await client.modules.findFirst({ where: moduleOfCourseWhere(id, courseId, ids), ...shape(options) });
    if (!module) {
      throw new NotFoundError('Module not found');
    }
    return module;
  }

  return { requireProject, requireEvent, requireGroup, requireEnrollee, requireAssessment, requireScore, requireModuleOfEvent };
}
