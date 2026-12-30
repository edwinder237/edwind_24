import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireProject, requireAssessment } from '../../../lib/api/orgGuards.js';

export default createHandler({ scope: 'org', POST: async (req, res) => {
  const {
      projectId,
      courseAssessmentId,
      isActive
    } = req.body;
    const createdBy = req.orgContext.userId;

    // Validation
    if (!projectId || !courseAssessmentId || isActive === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Project ID, course assessment ID, and isActive status are required'
      });
    }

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

    // Check if override already exists
    const existingOverride = await prisma.project_assessment_config.findUnique({
      where: {
        unique_project_assessment: {
          projectId: project.id,
          courseAssessmentId: assessment.id
        }
      }
    });

    let override;

    if (existingOverride) {
      // Update existing override
      override = await prisma.project_assessment_config.update({
        where: {
          unique_project_assessment: {
            projectId: project.id,
            courseAssessmentId: assessment.id
          }
        },
        data: {
          isActive,
          updatedBy: createdBy
        },
        include: {
          project: {
            select: {
              id: true,
              title: true,
              cuid: true
            }
          },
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
      override = await prisma.project_assessment_config.create({
        data: {
          projectId: project.id,
          courseAssessmentId: assessment.id,
          isActive,
          createdBy
        },
        include: {
          project: {
            select: {
              id: true,
              title: true,
              cuid: true
            }
          },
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
    }

    res.status(200).json({
      success: true,
      message: `Assessment ${isActive ? 'activated' : 'deactivated'} for project`,
      override: withoutRecorderIds(override),
      action: existingOverride ? 'updated' : 'created'
    });
}
});
