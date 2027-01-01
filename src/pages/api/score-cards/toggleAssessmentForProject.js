import prisma from '../../../lib/prisma';
import { id, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireProject, requireAssessment } from '../../../lib/api/orgGuards.js';
import { madeMeanwhile } from '../../../lib/errors/index.js';

/**
 * Toggle assessment active status for a specific project
 * This creates or updates a project_assessment_config override
 */
export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectId: id('The project\'s number'),
        courseAssessmentId: id('The assessment\'s number'),
        isActive: yesNo('Whether it is active'),
      },
    },
  },
  POST: async (req, res) => {
    const { projectId, courseAssessmentId, isActive } = req.body;
    const createdBy = req.orgContext.userId;

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId);

    // The assessment must belong to a course of the caller's organization
    const assessment = await requireAssessment(req, courseAssessmentId, {
      include: {
        course: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    const parsedProjectId = project.id;
    const parsedAssessmentId = assessment.id;

    // Check if override already exists
    const existingOverride = await prisma.project_assessment_config.findUnique({
      where: {
        unique_project_assessment: {
          projectId: parsedProjectId,
          courseAssessmentId: parsedAssessmentId
        }
      }
    });

    let result;

    if (existingOverride) {
      // Update existing override
      result = await prisma.project_assessment_config.update({
        where: { id: existingOverride.id },
        data: {
          isActive: isActive,
          updatedBy: createdBy,
          updatedAt: new Date()
        },
        include: {
          courseAssessment: {
            include: {
              course: {
                select: {
                  id: true,
                  title: true
                }
              }
            }
          }
        }
      });
    } else {
      // Create new override
      result = await prisma.project_assessment_config.create({
        data: {
          projectId: parsedProjectId,
          courseAssessmentId: parsedAssessmentId,
          isActive: isActive,
          createdBy: createdBy
        },
        include: {
          courseAssessment: {
            include: {
              course: {
                select: {
                  id: true,
                  title: true
                }
              }
            }
          }
        }
      }).catch(madeMeanwhile('This assessment was switched at the same moment. Reload the page to see how it is now'));
    }

    const actionText = isActive ? 'enabled' : 'disabled';

    res.status(200).json({
      success: true,
      message: `Assessment "${assessment.title}" has been ${actionText} for this project`,
      config: withoutRecorderIds(result),
      isActive: result.isActive
    });
  }
});
