import { createHandler } from '../../../../../lib/api/createHandler';
import { id, optional, text } from '../../../../../lib/api/accepts.js';
import prisma from '../../../../../lib/prisma';
import { holdPerson, isOneOf } from '../../../../../lib/organization/organizationPeople.js';

const query = { id: text('The person\'s number') };

export default createHandler({
  scope: 'admin',
  accepts: {
    GET: { query },
    PUT: { query, body: { roleId: optional(id('The role\'s number')) } } // none: the person has no role any more
  },

  GET: async (req, res) => {
    const { organizationId } = req.orgContext;
    const { id: userId } = req.query;

    const targetUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, sub_organizationId: true, email: true }
    });

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!await isOneOf(prisma, targetUser, req.orgContext)) {
      return res.status(403).json({ error: 'User does not belong to your organization' });
    }

    const assignment = await prisma.user_role_assignments.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId
        }
      },
      include: {
        role: {
          select: {
            id: true,
            slug: true,
            name: true,
            description: true,
            hierarchyLevel: true
          }
        }
      }
    });

    return res.status(200).json({
      appRole: assignment?.role || null,
      assignedAt: assignment?.assignedAt || null
    });
  },

  PUT: async (req, res) => {
    const { organizationId, userId: adminWorkosId } = req.orgContext;
    const { id: userId } = req.query;

    const targetUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, sub_organizationId: true, email: true }
    });

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!await isOneOf(prisma, targetUser, req.orgContext)) {
      return res.status(403).json({ error: 'User does not belong to your organization' });
    }

    const { roleId } = req.body;

    if (!roleId) {
      await prisma.$transaction(async (tx) => {
        await holdPerson(tx, userId);
        await tx.user_role_assignments.deleteMany({ where: { userId, organizationId } });
      });

      return res.status(200).json({
        success: true,
        message: 'Role assignment removed',
        appRole: null
      });
    }

    const role = await prisma.system_roles.findUnique({
      where: { id: roleId }
    });

    if (!role) {
      return res.status(400).json({ error: 'Invalid role ID' });
    }

    const assignment = await prisma.$transaction(async (tx) => {
      await holdPerson(tx, userId);
      return tx.user_role_assignments.upsert({
        where: {
          userId_organizationId: {
            userId,
            organizationId
          }
        },
        update: {
          roleId: role.id,
          assignedBy: adminWorkosId,
          isActive: true,
          assignedAt: new Date() // an invitation under way sees by it that the role was given anew
        },
        create: {
          userId,
          organizationId,
          roleId: role.id,
          assignedBy: adminWorkosId,
          isActive: true
        },
        include: {
          role: {
            select: {
              id: true,
              slug: true,
              name: true,
              description: true,
              hierarchyLevel: true
            }
          }
        }
      });
    });

    return res.status(200).json({
      success: true,
      message: `Role updated to ${role.name}`,
      appRole: assignment.role,
      assignedAt: assignment.assignedAt
    });
  }
});
