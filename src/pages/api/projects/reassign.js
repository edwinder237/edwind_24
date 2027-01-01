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

import { createHandler } from '../../../lib/api/createHandler';
import { id, key } from '../../../lib/api/accepts.js';
import { findColleague } from '../../../lib/api/signedInPerson.js';
import { withOwn } from '../../../lib/prisma/tenancy.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number'), newUserId: key('The new owner') } } },
  POST: async (req, res) => {
    const { orgContext, body: { projectId, newUserId } } = req;

    // Verify project exists and belongs to the organization
    const existingProject = await req.db.projects.findUnique({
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
    const newUser = await findColleague(req, newUserId);

    if (!newUser) {
      throw new NotFoundError('User not found in your organization');
    }

    // Check if user is already the owner (CreatedBy is the foreign key field in projects)
    if (existingProject.CreatedBy === newUserId) {
      throw new ValidationError('User is already the owner of this project');
    }

    // Both were found above, in the caller's organization: req.db can't check a person
    const updatedProject = await req.db.$raw.projects.update({
      where: { id: existingProject.id },
      data: { CreatedBy: newUser.id },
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
