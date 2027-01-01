/**
 * ============================================
 * POST /api/participant-roles/ensure-default
 * ============================================
 *
 * Ensures a default participant role exists for the current organization.
 * If no active role exists, creates one titled "Learner", or brings back a deleted one of that title.
 *
 * Body: projectId (optional): the project that needs a role
 *
 * Response:
 * {
 *   success: true,
 *   role: {...},
 *   created: boolean
 * }
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id, optional } from '../../../lib/api/accepts.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { subOrganizationForNew } from '../../../lib/prisma/tenancy.js';
import { bringBack } from '../../../lib/organization/deletedNames.js';

const DEFAULT_TITLE = 'Learner';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: optional(id('The project\'s number')) } } },
  POST: async (req, res) => {
    const { orgContext } = req;
    // For a project, the role goes where the project is: its people can only have a role from there
    const { projectId } = req.body;
    const project = projectId ? await requireProject(req, projectId, { select: { sub_organizationId: true } }) : null;
    const subOrgId = project ? project.sub_organizationId : subOrganizationForNew(orgContext);

    if (!subOrgId) {
      return res.status(400).json({
        success: false,
        message: 'No sub-organization found'
      });
    }

    // Check if ANY active role exists for this sub-org
    const existingRole = await req.db.sub_organization_participant_role.findFirst({
      where: {
        sub_organizationId: subOrgId,
        isActive: true
      }
    });

    if (existingRole) {
      return res.status(200).json({
        success: true,
        role: existingRole,
        created: false
      });
    }

    // No roles exist — create the default
    const deleted = await req.db.sub_organization_participant_role.findFirst({ where: { title: DEFAULT_TITLE, sub_organizationId: subOrgId } });
    if (deleted) {
      await bringBack(req.db.sub_organization_participant_role, deleted, { updatedBy: orgContext.userId }, 'The role was just added. Try again.');
      return res.status(201).json({ success: true, role: { ...deleted, isActive: true }, created: true });
    }
    const defaultRole = await req.db.sub_organization_participant_role.create({
      data: {
        title: DEFAULT_TITLE,
        description: 'Default participant role',
        sub_organizationId: subOrgId,
        isActive: true,
        isSystemDefault: true,
        createdBy: orgContext.userId
      }
    });

    return res.status(201).json({
      success: true,
      role: defaultRole,
      created: true
    });
  }
});
