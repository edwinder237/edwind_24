/**
 * ============================================
 * GET /api/projects/fetchProjects
 * ============================================
 *
 * Returns projects for the current organization.
 * FIXED: Previously leaked projects across organizations even with accessallprojects check.
 *
 * Permissions:
 * - Admins or users with "projects:read": See all projects in their organization
 * - Regular users: See only projects they created or are assigned to
 *
 * Response:
 * {
 *   projects: [...]
 * }
 */

import { createHandler } from '../../../lib/api/createHandler';
import { signedInPerson } from '../../../lib/api/signedInPerson.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { PROJECT_LIST_FIELDS } from '../../../lib/projects/projectFields.js';
import { canViewAll } from '../../../lib/auth/permissionService.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { orgContext } = req;

    const dbUser = await signedInPerson(req);

    if (!dbUser) {
      return res.status(401).json({ error: 'User not found in database' });
    }

    // Check if user can view all projects:
    // - isAdmin (WorkOS admin)
    // - canViewAll checks for 'projects:read' or legacy 'accessallprojects' permission
    const hasAccessAllProjects = orgContext.isAdmin || canViewAll(orgContext.permissions, 'projects');

    // Build where clause based on permissions
    const whereClause = hasAccessAllProjects
      ? {} // Can see all projects in organization (admin or has permission)
      : { CreatedBy: dbUser.id }; // Can only see their own projects

    const projects = await req.db.projects.findMany({
      where: whereClause,
      orderBy: {
        createdAt: 'desc'
      },
      select: PROJECT_LIST_FIELDS
    });

    return res.status(200).json({ projects: projectAnswer(projects, readSubOrganizationIds(orgContext)) });
  }
});
