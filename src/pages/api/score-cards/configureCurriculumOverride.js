import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireAssessment } from '../../../lib/api/orgGuards.js';
import { requireCurriculum, subOrgIdsOf, readId } from '../../../lib/learning/ownLearning.js';

export default createHandler({ scope: 'org', POST: async (req, res) => {
  const {
      curriculumId,
      courseAssessmentId,
      isActive,
      createdBy = 'system' // Should get from session/auth
    } = req.body;

    // Validation
    if (!curriculumId || !courseAssessmentId || isActive === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Curriculum ID, course assessment ID, and isActive status are required'
      });
    }

    // The curriculum must be one of the caller's organization
    const curriculum = await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), readId(curriculumId, 'curriculum'));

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
    const existingOverride = await prisma.curriculum_assessment_config.findUnique({
      where: {
        unique_curriculum_assessment: {
          curriculumId: curriculum.id,
          courseAssessmentId: assessment.id
        }
      }
    });

    let override;

    if (existingOverride) {
      // Update existing override
      override = await prisma.curriculum_assessment_config.update({
        where: {
          unique_curriculum_assessment: {
            curriculumId: curriculum.id,
            courseAssessmentId: assessment.id
          }
        },
        data: {
          isActive,
          updatedBy: createdBy
        },
        include: {
          curriculum: {
            select: {
              id: true,
              title: true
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
      override = await prisma.curriculum_assessment_config.create({
        data: {
          curriculumId: curriculum.id,
          courseAssessmentId: assessment.id,
          isActive,
          createdBy
        },
        include: {
          curriculum: {
            select: {
              id: true,
              title: true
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
      message: `Assessment ${isActive ? 'activated' : 'deactivated'} for curriculum`,
      override,
      action: existingOverride ? 'updated' : 'created'
    });
}
});
