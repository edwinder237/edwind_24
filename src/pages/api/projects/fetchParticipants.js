/**
 * ============================================
 * POST /api/projects/fetchParticipants
 * ============================================
 *
 * Returns all active participants for a project.
 * FIXED: Previously leaked participant data across organizations.
 *
 * Body:
 * - projectId (required): Project ID to fetch participants for
 *
 * Response:
 * [
 *   {
 *     id: number,
 *     participant: {...},
 *     status: string
 *   }
 * ]
 */

import prisma from '../../../lib/prisma';
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { withForeignParticipantsReduced } from '../../../lib/participants/toolAccessScope';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number') } } },
  POST: async (req, res) => {
    const { projectId } = req.body;
    const { orgContext } = req;

    // Verify project ownership
    const projectOwnership = await scopedFindUnique(orgContext, 'projects', {
      where: { id: projectId }
    });

    if (!projectOwnership) {
      throw new NotFoundError('Project not found');
    }

    try {
    const projectParticipants = await prisma.project_participants.findMany({
      where: {
        projectId,
        status: { not: "removed" } // Only fetch active participants
      },
      include: {
        participant: {
          include: {
            training_recipient: true, // Include training recipient info
            role: true, // Include role information
            toolAccesses: {
              where: {
                isActive: true // Only include active tool accesses
              },
              orderBy: {
                tool: 'asc' // Sort tools alphabetically
              }
            }
          }
        }
      },
      orderBy: {
        id: "desc", // or 'asc' for ascending order
      },
    });

    res.status(200).json(withForeignParticipantsReduced(projectParticipants, orgContext.subOrganizationIds));
    } catch (error) {
      logFailure('[fetchParticipants] Error:', error, req);
      throw error;
    }
  }
});