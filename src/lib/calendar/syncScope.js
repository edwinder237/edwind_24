/**
 * Which events a full calendar sync may take.
 *
 * A full sync writes events into the caller's own calendar, so it must only
 * ever take events of projects in the caller's organisation (its
 * sub-organisations), and only from active project statuses.
 *
 * Kept free of database imports so unit tests can check the rule directly.
 */

/**
 * Builds the Prisma `where` for the events of a full sync.
 *
 * @param {Object} input
 * @param {number[]} input.subOrganizationIds - The caller's sub-organisations (from the org context)
 * @param {unknown} [input.projectId] - Optional: limit to one project (still within the organisation)
 * @param {boolean} [input.futureOnly=true] - Only events that end in the future
 * @param {string[]} input.syncableStatuses - Project statuses that may sync
 * @param {Date} [input.now]
 * @returns {Object} Prisma where clause for `events`
 * @throws {Error} Without at least one sub-organisation, or with a project id that is not a whole number
 */
export function buildFullSyncWhere({ subOrganizationIds, projectId, futureOnly = true, syncableStatuses, now = new Date() }) {
  const ids = Array.isArray(subOrganizationIds)
    ? subOrganizationIds.filter((id) => Number.isInteger(id))
    : [];
  if (ids.length === 0) {
    // Fail closed: never sync without knowing the caller's organisation
    throw new Error('A calendar sync needs the caller\'s organisation');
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
      projectStatus: { in: syncableStatuses },
    },
  };
}
