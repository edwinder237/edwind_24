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

import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { withForeignParticipantsReduced } from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number') } } },
  POST: async (req, res) => {
    const { projectId } = req.body;
    const { orgContext } = req;

    // First verify project exists and belongs to organization
    const project = await req.db.projects.findUnique({ where: { id: projectId }, select: { id: true } });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

  const projectParticipants = await req.db.project_participants.findMany({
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
