import { createHandler } from '../../../lib/api/createHandler';
import { STAYS, id, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { textToSave } from '../../../lib/api/partialUpdate.js';
import { nameOfDeleted } from '../../../lib/organization/deletedNames.js';

const query = { id: id('The role\'s number') };

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query },
    PUT: {
      query,
      body: {
        title: text('The title of the role'),
        description: optional(text('The description')),
        isActive: optional(yesNo('Whether the role is used'), { empty: STAYS })
      }
    },
    DELETE: { query }
  },
  GET: async (req, res) => {
    const { id: roleId } = req.query;

    const role = await req.db.sub_organization_participant_role.findUnique({
      where: { id: roleId },
      include: {
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        },
        _count: {
          select: {
            participants: true,
            course_participant_roles: true,
            module_participant_roles: true
          }
        }
      }
    });

    if (!role) {
      throw new NotFoundError('Participant role not found');
    }

    const roleWithDetails = {
      id: role.id,
      title: role.title,
      description: role.description,
      isActive: role.isActive,
      organization: role.sub_organization.title,
      sub_organizationId: role.sub_organizationId,
      usageCount: role._count.participants + role._count.course_participant_roles + role._count.module_participant_roles,
      participantCount: role._count.participants,
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
      createdBy: role.createdBy,
      updatedBy: role.updatedBy
    };

    return res.status(200).json(roleWithDetails);
  },
  PUT: async (req, res) => {
    const { orgContext } = req;
    const { id: roleId } = req.query;
    const { title, description, isActive } = req.body;

    if (!title.trim()) {
      throw new ValidationError('Role title is required');
    }

    // Verify role exists and belongs to user's organization
    const existingRole = await req.db.sub_organization_participant_role.findUnique({
      where: { id: roleId },
      include: {
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    if (!existingRole) {
      throw new NotFoundError('Participant role not found');
    }

    // Check if another role with the same title exists in the same organization
    const duplicateRole = await req.db.sub_organization_participant_role.findFirst({
      where: {
        title: title.trim(),
        sub_organizationId: existingRole.sub_organizationId,
        NOT: {
          id: roleId
        }
      },
      select: { isActive: true }
    });

    if (duplicateRole) {
      return res.status(409).json({ error: duplicateRole.isActive ? 'Role with this title already exists in your organization' : nameOfDeleted('role') });
    }

    // Update role using scoped update
    const updatedRole = await req.db.sub_organization_participant_role.update({
      where: { id: roleId },
      data: {
        title: title.trim(),
        description: textToSave(description && description.trim()), // null: emptied
        isActive,
        updatedBy: orgContext.userId
      }
    });

    // Fetch the updated role with relations
    const roleWithRelations = await req.db.sub_organization_participant_role.findUnique({
      where: { id: updatedRole.id },
      include: {
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    return res.status(200).json({
      id: roleWithRelations.id,
      title: roleWithRelations.title,
      description: roleWithRelations.description,
      isActive: roleWithRelations.isActive,
      organization: roleWithRelations.sub_organization.title,
      sub_organizationId: roleWithRelations.sub_organizationId,
      createdAt: roleWithRelations.createdAt,
      updatedAt: roleWithRelations.updatedAt,
      createdBy: roleWithRelations.createdBy,
      updatedBy: roleWithRelations.updatedBy
    });
  },
  DELETE: async (req, res) => {
    const { orgContext } = req;
    const { id: roleId } = req.query;

    // Verify role exists and belongs to user's organization
    const existingRole = await req.db.sub_organization_participant_role.findUnique({
      where: { id: roleId },
      include: {
        _count: {
          select: {
            participants: true
          }
        }
      }
    });

    if (!existingRole) {
      throw new NotFoundError('Participant role not found');
    }

    // Check if role is being used by participants
    const participantCount = existingRole._count.participants;
    if (participantCount > 0) {
      return res.status(409).json({
        error: `Cannot delete role. It is currently assigned to ${participantCount} participant(s).`,
        participantCount: participantCount
      });
    }

    // Soft delete - set isActive to false instead of hard delete
    await req.db.sub_organization_participant_role.update({
      where: { id: roleId },
      data: {
        isActive: false,
        updatedBy: orgContext.userId
      }
    });

    return res.status(200).json({ message: 'Participant role deleted successfully' });
  }
});
