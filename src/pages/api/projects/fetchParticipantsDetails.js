/**
 * ============================================
 * POST /api/projects/fetchParticipantsDetails
 * ============================================
 *
 * Returns participants for a specific project.
 * FIXED: Previously allowed access to any project without org validation.
 *
 * Request Body:
 * {
 *   projectId: number
 * }
 *
 * Response:
 * [
 *   {
 *     participant: {...},
 *     group: {...},
 *     training_recipient: {...}
 *   }
 * ]
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { ownContent } from '../../../lib/prisma/tenancy.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { withForeignParticipantsReduced } from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { projectId } = req.body;
    const { orgContext } = req;

    // Validate projectId
    if (!projectId || isNaN(parseInt(projectId))) {
      throw new ValidationError('Invalid project ID');
    }

    // First verify project exists and belongs to organization
    const project = await scopedFindUnique(orgContext, 'projects', {
      where: { id: parseInt(projectId) }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

  // Fetch project participants (already org-scoped through project validation)
  const projectParticipants = await prisma.project_participants.findMany({
    where: {
      projectId: parseInt(projectId),
      status: { not: 'removed' } // Only fetch active participants
    },
    include: {
      participant: {
        include: {
          training_recipient: true,
          role: true,
          toolAccesses: {
            where: {
              isActive: true
            },
            orderBy: {
              tool: 'asc'
            }
          }
        }
      },
      training_recipient: true,
      group: {
        where: { group: { project: ownContent(orgContext.subOrganizationIds) } },
        include: {
          group: true
        }
      }
    },
    orderBy: {
      id: 'desc'
    }
  });

    // An organisation's data: never stored by a shared cache
    res.setHeader('Cache-Control', 'private, no-store');

    return res.status(200).json(withForeignParticipantsReduced(projectParticipants, orgContext.subOrganizationIds));
  }
});
