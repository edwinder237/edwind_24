import prisma from "../../../lib/prisma";
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withOwn } from '../../../lib/prisma/tenancy.js';
import { publicSurvey } from '../../../lib/learning/surveySettings';
import { subOrgIdsOf, requireCurriculum } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { curriculumId: id('The curriculum\'s number') } } },
  GET: async (req, res) => {
    const { curriculumId } = req.query;

    // The curriculum must be the organisation's own
    await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), curriculumId);

    const surveys = await prisma.curriculum_surveys.findMany({
      where: {
        curriculumId,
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
      surveys: surveys.map((survey) => publicSurvey(withOwn(survey, ['triggerCourse'], subOrgIdsOf(req.orgContext))))
    });
  }
});
