import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { ownContent, ownOrNull } from '../../../lib/prisma/tenancy.js';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import { requireOwnRecord, ownModuleSubOrganization, requireActiveRoleOf } from '../../../lib/learning/ownRecords';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    // Get role assignments for a module
    const { moduleId } = req.query;

    if (!moduleId) {
      return res.status(400).json({ error: 'Module ID is required' });
    }

    // The module must be the organisation's own
    const parsedModuleId = readId(moduleId, 'module');
    const subOrganizationId = await ownModuleSubOrganization(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);

    const assignments = await prisma.module_participant_roles.findMany({
      where: {
        moduleId: parsedModuleId,
        role: ownContent(subOrgIdsOf(req.orgContext))
      },
      include: {
        role: true
      },
      orderBy: {
        role: {
          title: 'asc'
        }
      }
    });

    const availableRoles = await prisma.sub_organization_participant_role.findMany({
      where: {
        sub_organizationId: subOrganizationId,
        isActive: true
      },
      orderBy: {
        title: 'asc'
      }
    });

    return res.status(200).json({
      assignments,
      availableRoles
    });
  },

  POST: async (req, res) => {
    // Add role assignment to a module
    const { moduleId: postModuleId, roleId, isRequired = true } = req.body || {};

    if (!postModuleId || !roleId) {
      return res.status(400).json({ error: 'Module ID and Role ID are required' });
    }

    // The module must be the organisation's own, and the role an active one of
    // the same sub-organisation
    const parsedModuleId = readId(postModuleId, 'module');
    const parsedRoleId = readId(roleId, 'role');
    const subOrganizationId = await ownModuleSubOrganization(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);
    await requireActiveRoleOf(prisma, subOrganizationId, parsedRoleId);

    // Check if assignment already exists
    const existing = await prisma.module_participant_roles.findUnique({
      where: {
        moduleId_roleId: {
          moduleId: parsedModuleId,
          roleId: parsedRoleId
        }
      }
    });

    if (existing) {
      return res.status(400).json({ error: 'This role is already assigned to the module' });
    }

    const newAssignment = await prisma.module_participant_roles.create({
      data: {
        moduleId: parsedModuleId,
        roleId: parsedRoleId,
        isRequired: isRequired !== false,
        createdBy: req.orgContext.userId
      },
      include: {
        role: true
      }
    });

    return res.status(201).json(newAssignment);
  },

  PUT: async (req, res) => {
    // Update role assignment
    const { id, isRequired: updateIsRequired } = req.body || {};

    if (!id) {
      return res.status(400).json({ error: 'Assignment ID is required' });
    }

    // The assignment must be of one of the organisation's own modules
    const assignmentId = readId(id, 'assignment');
    await requireOwnRecord(prisma, 'module_participant_roles', subOrgIdsOf(req.orgContext), assignmentId, 'Role assignment');

    const updatedAssignment = await prisma.module_participant_roles.update({
      where: { id: assignmentId },
      data: {
        isRequired: typeof updateIsRequired === 'boolean' ? updateIsRequired : undefined,
        updatedBy: req.orgContext.userId
      },
      include: {
        role: true
      }
    });

    return res.status(200).json({ ...updatedAssignment, role: ownOrNull(updatedAssignment.role, subOrgIdsOf(req.orgContext)) });
  },

  DELETE: async (req, res) => {
    // Remove role assignment
    const { id: deleteId } = req.query;

    if (!deleteId) {
      return res.status(400).json({ error: 'Assignment ID is required' });
    }

    // The assignment must be of one of the organisation's own modules
    const assignmentId = readId(deleteId, 'assignment');
    await requireOwnRecord(prisma, 'module_participant_roles', subOrgIdsOf(req.orgContext), assignmentId, 'Role assignment');

    await prisma.module_participant_roles.delete({
      where: { id: assignmentId }
    });

    return res.status(200).json({ message: 'Role assignment removed successfully' });
  }
});
