/**
 * Which events a full calendar sync may take.
 *
 * A full sync writes events into the caller's own calendar, so it must only
 * ever take events of projects the caller may see: in the caller's
 * organisation (its sub-organisations), and, for a member who may only see
 * their own projects, only projects they created. The same rule as the
 * project list. Only projects that are going on sync. One with a status that
 * isn't the app's own counts as in planning, so it is among them.
 *
 * Kept free of database imports so unit tests can check the rule directly.
 */
import { CLOSED_PROJECT_STATUS } from '../../constants/index.js';

/**
 * Builds the Prisma `where` for the events of a full sync.
 *
 * @param {Object} input
 * @param {number[]} input.subOrganizationIds - The caller's sub-organisations (from the org context)
 * @param {boolean} input.viewAllProjects - True if the caller may see every project of the organisation
 * @param {string} [input.createdBy] - The caller's user id; required when viewAllProjects is not true
 * @param {unknown} [input.projectId] - Optional: limit to one project (still within the organisation)
 * @param {boolean} [input.futureOnly=true] - Only events that end in the future
 * @param {boolean} [input.closed=false] - The events that stay out because their project is closed, to say so
 * @param {Date} [input.now]
 * @returns {Object} Prisma where clause for `events`
 * @throws {Error} Without at least one sub-organisation, without a creator for a caller limited to their own
 *   projects, or with a project id that is not a whole number
 */
export function buildFullSyncWhere({ subOrganizationIds, viewAllProjects, createdBy, projectId, futureOnly = true, closed = false, now = new Date() }) {
  const ids = Array.isArray(subOrganizationIds)
    ? subOrganizationIds.filter((id) => Number.isInteger(id))
    : [];
  if (ids.length === 0) {
    // Fail closed: never sync without knowing the caller's organisation
    throw new Error('A calendar sync needs the caller\'s organisation');
  }

  // Same rule as the project list: everyone else sees only the projects they created
  const ownOnly = viewAllProjects !== true;
  if (ownOnly && (typeof createdBy !== 'string' || createdBy === '')) {
    throw new Error('A calendar sync limited to own projects needs the caller\'s user id');
  }

  let project;
  if (projectId !== undefined && projectId !== null && projectId !== '') {
    project = Number(projectId);
    if (!Number.isInteger(project) || project <= 0) {
      throw new Error('Invalid project id');
    }
  }

  return {
    ...(project ? { projectId: project } : {}),
    ...(futureOnly ? { end: { gte: now } } : {}),
    project: {
      sub_organizationId: { in: ids },
      ...(ownOnly ? { CreatedBy: createdBy } : {}),
      projectStatus: { [closed ? 'in' : 'notIn']: CLOSED_PROJECT_STATUS },
    },
  };
}
