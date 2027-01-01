/**
 * ============================================
 * POST /api/projects/fetchEvents
 * ============================================
 *
 * Returns all events for a project with course and attendance data.
 * FIXED: Previously leaked event data across organizations.
 *
 * Body:
 * - projectId (required): Project ID to fetch events for
 *
 * Response:
 * {
 *   events: [...]
 * }
 */

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { attendeesStillIn } from '../../../lib/projects/projectMembers.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { projectId } = req.body;

    if (!projectId) {
      throw new ValidationError('Project ID is required');
    }

    // The project must be the caller's organization's
    const { id } = await requireProject(req, projectId, { select: { id: true } });
    const ids = readSubOrganizationIds(req.orgContext);
    const own = { sub_organizationId: { in: ids } };

    try {
    const events = await prisma.events.findMany({
      where: {
        projectId: id,
      },
      
        include: {
          course: {
            include: {
              modules: {
                include: {
                  activities: {
                    orderBy: {
                      ActivityOrder: 'asc'
                    }
                  }
                },
                orderBy: {
                  moduleOrder: 'asc'
                }
              }
            }
          },
          supportActivity: {
            include: {
              curriculum: {
                select: {
                  id: true,
                  title: true,
                  sub_organizationId: true
                }
              }
            }
          },
          event_attendees: {
            include: {
              enrollee:{
                select:{
                  status:true,
                  participant:true
                }
              }
            }
          },
          event_groups:{
            where: { groups: { project: own } },
            include:{
              groups:{
                select:{
                  id: true,
                  groupName: true,
                  chipColor: true,
                  projectId: true
                  // Don't include participants - they should come from event_attendees only
                }
              }
            }
          }
        },
      
    });

    const shown = events.map((event) => ({ ...event, event_attendees: attendeesStillIn(event.event_attendees) }));
    res.status(200).json({ events: projectAnswer(shown, ids) });
    } catch (error) {
      logFailure('[fetchEvents] Error:', error, req);
      throw error;
    }
  }
});
