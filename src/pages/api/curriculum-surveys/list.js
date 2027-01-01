import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutOlderLinks } from '../../../lib/prisma/olderLinks.js';
import { publicSurvey } from '../../../lib/learning/surveySettings';
import { requireCurriculum } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { curriculumId: id('The curriculum\'s number') } } },
  GET: async (req, res) => {
    const { curriculumId } = req.query;

    // The curriculum must be the organisation's own
    await requireCurriculum(req.db, curriculumId);

    const surveys = await req.db.curriculum_surveys.findMany({
      where: {
        curriculumId,
        isActive: true
      },
      include: {
        triggerCourse: {
          select: { id: true, title: true }
        }
      },
      orderBy: [
        { displayOrder: 'asc' },
        { createdAt: 'desc' }
      ]
    });

    res.status(200).json({
      success: true,
      surveys: surveys.map((survey) => publicSurvey(withoutOlderLinks(survey, ['triggerCourse'])))
    });
  }
});
