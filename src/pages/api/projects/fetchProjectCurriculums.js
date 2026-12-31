/**
 * ============================================
 * POST /api/projects/fetchProjectCurriculums
 * ============================================
 *
 * Fetches all curriculums for a specific project.
 * FIXED: Previously accepted any projectId without validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    try {
    const { projectId } = req.body;

    if (!projectId) {
      throw new ValidationError('Project ID is required');
    }

    // The project must be the caller's organization's
    const ids = readSubOrganizationIds(req.orgContext);
    const own = { sub_organizationId: { in: ids } };
    const projectCurriculums = await requireProject(req, projectId, {
      select: {
        project_curriculums: {
          where: { curriculum: own },
          select: {
            curriculum: {
              select: {
                id: true,
                title: true,
                sub_organizationId: true,
                curriculum_courses: {
                  where: { course: own },
                  select: {
                    course: {
                      select: {
                        id: true,
                        title: true,
                        sub_organizationId: true,
                        modules: {
                          select: {
                            id: true,
                            customDuration: true,
                            activities: {
                              select: {
                                duration: true
                              }
                            }
                          }
                        },
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    });

    res.status(200).json(projectAnswer(projectCurriculums.project_curriculums, ids));
    } catch (error) {
      logFailure('Error fetching project curriculums:', error, req);
      throw error;
    }
  }
});
