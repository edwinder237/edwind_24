/**
 * ============================================
 * POST /api/projects/reassign
 * ============================================
 *
 * Reassigns project ownership to another user within the organization.
 *
 * Body:
 * - projectId (required): Project ID to reassign
 * - newUserId (required): User ID of the new owner
 *
 * Response:
 * {
 *   success: true,
 *   message: 'Project reassigned successfully',
 *   project: {...}
 * }
 */

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { id, key } from '../../../lib/api/accepts.js';
import { scopedFindUnique, scopedUpdate } from '../../../lib/prisma/scopedQueries.js';
import { withOwn } from '../../../lib/prisma/tenancy.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number'), newUserId: key('The new owner') } } },
  POST: async (req, res) => {
    const { orgContext, body: { projectId, newUserId } } = req;

    // Verify project exists and belongs to the organization
    const existingProject = await scopedFindUnique(orgContext, 'projects', {
      where: { id: projectId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true
          }
        }
      }
    });

    if (!existingProject) {
      throw new NotFoundError('Project not found');
    }

    // Verify the new user exists and belongs to the same organization
    // Users are linked to organizations via their sub_organization
    const newUser = await prisma.user.findFirst({
      where: {
        id: newUserId,
        sub_organizationId: {
          in: orgContext.subOrganizationIds
        }
      },
      select: {
        id: true,
        name: true,
        email: true
      }
    });

    if (!newUser) {
      throw new NotFoundError('User not found in your organization');
    }

    // Check if user is already the owner (CreatedBy is the foreign key field in projects)
    if (existingProject.CreatedBy === newUserId) {
      throw new ValidationError('User is already the owner of this project');
    }

    // Update the project owner using Prisma relation connect syntax
    // The projects model uses 'CreatedBy' as the FK and 'user' as the relation name
    const updatedProject = await scopedUpdate(orgContext, 'projects', {
      where: {
        id: projectId
      },
      data: {
        user: {
          connect: { id: newUserId }
        }
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true
          }
        },
        training_recipient: {
          select: {
            id: true,
            name: true,
            sub_organizationId: true
          }
        }
      }
    });

    res.status(200).json({
      success: true,
      message: `Project reassigned to ${newUser.name}`,
      project: withOwn(updatedProject, ['training_recipient'], orgContext.subOrganizationIds),
      previousOwner: existingProject.user,
      newOwner: newUser
    });
  }
});
