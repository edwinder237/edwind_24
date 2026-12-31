import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { ownOrNull } from '../../../lib/prisma/tenancy.js';
import { publicSurvey } from '../../../lib/learning/surveySettings';
import { subOrgIdsOf, readId, requireCurriculum } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { curriculumId } = req.query;

    if (!curriculumId) {
      return res.status(400).json({
        success: false,
        message: 'Curriculum ID is required'
      });
    }

    // The curriculum must be the organisation's own
    const parsedCurriculumId = readId(curriculumId, 'curriculum');
    await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), parsedCurriculumId);

    const surveys = await prisma.curriculum_surveys.findMany({
      where: {
        curriculumId: parsedCurriculumId,
        isActive: true
      },
      include: {
        triggerCourse: {
          select: { id: true, title: true, sub_organizationId: true }
        }
      },
      orderBy: [
        { displayOrder: 'asc' },
        { createdAt: 'desc' }
      ]
    });

    res.status(200).json({
      success: true,
      surveys: surveys.map((survey) => publicSurvey({ ...survey, triggerCourse: ownOrNull(survey.triggerCourse, subOrgIdsOf(req.orgContext)) }))
    });
  }
});
