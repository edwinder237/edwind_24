import prisma from '../../../lib/prisma';
import { id, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireAssessment } from '../../../lib/api/orgGuards.js';
import { madeMeanwhile } from '../../../lib/errors/index.js';
import { requireCurriculum, subOrgIdsOf } from '../../../lib/learning/ownLearning.js';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        curriculumId: id('The curriculum\'s number'),
        courseAssessmentId: id('The assessment\'s number'),
        isActive: yesNo('Whether it is active'),
      },
    },
  },
  POST: async (req, res) => {
    const { curriculumId, courseAssessmentId, isActive } = req.body;
    const createdBy = req.orgContext.userId;

    // The curriculum must be one of the caller's organization
    const curriculum = await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), curriculumId);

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
      }).catch(madeMeanwhile('This assessment was switched at the same moment. Reload the page to see how it is now'));
    }

    res.status(200).json({
      success: true,
      message: `Assessment ${isActive ? 'activated' : 'deactivated'} for curriculum`,
      override: withoutRecorderIds(override),
      action: existingOverride ? 'updated' : 'created'
    });
  }
});
