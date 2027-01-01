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
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { ownContent } from '../../../lib/prisma/tenancy.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { withForeignParticipantsReduced } from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number') } } },
  POST: async (req, res) => {
    const { projectId } = req.body;
    const { orgContext } = req;

    // First verify project exists and belongs to organization
    const project = await scopedFindUnique(orgContext, 'projects', {
      where: { id: projectId }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

  // Fetch project participants (already org-scoped through project validation)
  const projectParticipants = await prisma.project_participants.findMany({
    where: {
      projectId,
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
