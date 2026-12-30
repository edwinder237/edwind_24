import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireAssessment, requireProject } from '../../../lib/api/orgGuards.js';
import { requireCurriculum, subOrgIdsOf, readId } from '../../../lib/learning/ownLearning.js';

export default createHandler({ scope: 'org', GET: async (req, res) => {
  const { assessmentId, projectId, curriculumId } = req.query;

    if (!assessmentId) {
      return res.status(400).json({
        success: false,
        message: 'Assessment ID is required'
      });
    }

    // The assessment must belong to a course of the caller's organization
    const assessment = await requireAssessment(req, assessmentId, {
      include: {
        course: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    // A project or a curriculum, when one is named, must be the caller's too
    const project = projectId ? await requireProject(req, projectId, { select: { id: true } }) : null;
    const curriculum = curriculumId
      ? await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), readId(curriculumId, 'curriculum'))
      : null;

    let finalStatus = {
      assessmentId: assessment.id,
      assessmentTitle: assessment.title,
      courseId: assessment.courseId,
      courseTitle: assessment.course.title,
      baseActive: assessment.isActive,
      isActive: assessment.isActive, // Will be overridden
      overrideLevel: 'none', // 'none', 'curriculum', 'project'
      overrideDetails: null
    };

    // Check for project override (highest precedence)
    if (project) {
      const projectOverride = await prisma.project_assessment_config.findUnique({
        where: {
          unique_project_assessment: {
            projectId: project.id,
            courseAssessmentId: assessment.id
          }
        },
        include: {
          project: {
            select: {
              id: true,
              title: true
            }
          }
        }
      });

      if (projectOverride) {
        finalStatus.isActive = projectOverride.isActive;
        finalStatus.overrideLevel = 'project';
        finalStatus.overrideDetails = {
          projectId: projectOverride.projectId,
          projectTitle: projectOverride.project.title,
          isActive: projectOverride.isActive,
          configuredAt: projectOverride.createdAt,
          lastUpdated: projectOverride.updatedAt
        };

        return res.status(200).json({
          success: true,
          status: finalStatus
        });
      }
    }

    // Check for curriculum override (if no project override)
    if (curriculum) {
      const curriculumOverride = await prisma.curriculum_assessment_config.findUnique({
        where: {
          unique_curriculum_assessment: {
            curriculumId: curriculum.id,
            courseAssessmentId: assessment.id
          }
        },
        include: {
          curriculum: {
            select: {
              id: true,
              title: true
            }
          }
        }
      });

      if (curriculumOverride) {
        finalStatus.isActive = curriculumOverride.isActive;
        finalStatus.overrideLevel = 'curriculum';
        finalStatus.overrideDetails = {
          curriculumId: curriculumOverride.curriculumId,
          curriculumTitle: curriculumOverride.curriculum.title,
          isActive: curriculumOverride.isActive,
          configuredAt: curriculumOverride.createdAt,
          lastUpdated: curriculumOverride.updatedAt
        };
      }
    }

    res.status(200).json({
      success: true,
      status: finalStatus
    });
}
});
