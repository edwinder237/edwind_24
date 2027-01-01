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

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindMany } from '../../../lib/prisma/scopedQueries.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { canViewAll } from '../../../lib/auth/permissionService.js';

/**
 * What the projects list reads of each project: what its cards, search, filters, sorts and the
 * training recipients page show, and no more (no curriculum, settings or person rows). A linked
 * record keeps its sub_organizationId so that projectAnswer can tell it is the organisation's own;
 * projectAnswer takes it out of the answer.
 */
export const PROJECT_LIST_FIELDS = Object.freeze({
  id: true,
  title: true,
  summary: true,
  projectStatus: true,
  projectType: true,
  tags: true,
  published: true,
  startDate: true,
  endDate: true,
  createdAt: true,
  CreatedBy: true,
  trainingRecipientId: true,
  backgroundImg: true,
  user: { select: { id: true, name: true } },
  training_recipient: { select: { name: true, img: true, sub_organizationId: true } },
  sub_organization: { select: { title: true, organization: { select: { title: true } } } },
  project_settings: { select: { startDate: true, endDate: true, timezone: true } },
  project_instructors: { select: { instructorType: true, instructor: { select: { firstName: true, lastName: true, sub_organizationId: true } } } }
});

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { orgContext } = req;

    // Get user from database
    const dbUser = await prisma.user.findUnique({
      where: { workos_user_id: orgContext.userId },
      select: { id: true }
    });

    if (!dbUser) {
      return res.status(401).json({ error: 'User not found in database' });
    }

    // Check if user can view all projects:
    // - isAdmin (WorkOS admin)
    // - canViewAll checks for 'projects:read' or legacy 'accessallprojects' permission
    const hasAccessAllProjects = orgContext.isAdmin || canViewAll(orgContext.permissions, 'projects');

    // Build where clause based on permissions
    // Note: scopedFindMany will automatically add sub_organizationId filter
    const whereClause = hasAccessAllProjects
      ? {} // Can see all projects in organization (admin or has permission)
      : { CreatedBy: dbUser.id }; // Can only see their own projects

    // Fetch projects with organization scoping
    const ids = readSubOrganizationIds(orgContext);
    const projects = await scopedFindMany(orgContext, 'projects', {
      where: whereClause,
      orderBy: {
        createdAt: 'desc'
      },
      select: PROJECT_LIST_FIELDS
    });

    return res.status(200).json({ projects: projectAnswer(projects, ids) });
  }
});
