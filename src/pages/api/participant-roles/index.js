import { createHandler } from '../../../lib/api/createHandler';
import { id, optional, text } from '../../../lib/api/accepts.js';
import { subOrganizationForNew } from '../../../lib/prisma/tenancy.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { bringBack } from '../../../lib/organization/deletedNames.js';

const TAKEN = 'Role with this title already exists in your organization';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        title: text('The title of the role'),
        description: optional(text('The description')),
        sub_organizationId: optional(id('The sub-organization\'s number'))
      }
    }
  },
  GET: async (req, res) => {
    // Fetch participant roles scoped to user's accessible sub-organizations
    const participantRoles = await req.db.sub_organization_participant_role.findMany({
      where: {
        isActive: true
      },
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
      },
      orderBy: {
        title: 'asc'
      }
    });

    // Transform data for response
    const rolesWithDetails = participantRoles.map(role => ({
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
    }));

    return res.status(200).json(rolesWithDetails);
  },
  POST: async (req, res) => {
    const { orgContext } = req;
    const { title, description, sub_organizationId } = req.body;

    if (!title.trim()) {
      throw new ValidationError('Role title is required');
    }

    const targetSubOrgId = sub_organizationId ?? subOrganizationForNew(orgContext);

    // Validate the sub_organizationId belongs to user's organization
    if (!orgContext.subOrganizationIds.includes(targetSubOrgId)) {
      throw new ValidationError('Invalid sub-organization');
    }

    // Check if role already exists in this organization
    const existingRole = await req.db.sub_organization_participant_role.findFirst({
      where: {
        title: title.trim(),
        sub_organizationId: targetSubOrgId
      },
      select: { id: true, isActive: true }
    });

    if (existingRole?.isActive) {
      return res.status(409).json({ error: TAKEN });
    }

    const typed = { description: description?.trim() || null };
    let newRole = existingRole;
    if (existingRole) {
      // The limit isn't asked: it counts the deleted roles as well, so this is no role more
      await bringBack(req.db.sub_organization_participant_role, existingRole, { ...typed, updatedBy: orgContext.userId }, TAKEN);
    } else {
      // Check custom roles limit
      const limitCheck = await enforceResourceLimit(orgContext.organizationId, RESOURCES.CUSTOM_ROLES);
      if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

      newRole = await req.db.sub_organization_participant_role.create({
        data: {
          title: title.trim(),
          ...typed,
          sub_organizationId: targetSubOrgId,
          createdBy: orgContext.userId
        }
      });
    }

    // Fetch the complete role with relations
    const roleWithRelations = await req.db.sub_organization_participant_role.findFirst({
      where: { id: newRole.id },
      include: {
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    return res.status(201).json({
      id: roleWithRelations.id,
      title: roleWithRelations.title,
      description: roleWithRelations.description,
      isActive: roleWithRelations.isActive,
      organization: roleWithRelations.sub_organization.title,
      sub_organizationId: roleWithRelations.sub_organizationId,
      usageCount: 0,
      participantCount: 0,
      createdAt: roleWithRelations.createdAt,
      updatedAt: roleWithRelations.updatedAt,
      createdBy: roleWithRelations.createdBy,
      updatedBy: roleWithRelations.updatedBy
    });
  }
});
