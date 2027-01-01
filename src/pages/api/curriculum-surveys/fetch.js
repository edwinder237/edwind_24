import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutOlderLinks } from '../../../lib/prisma/olderLinks.js';
import { requireSurvey } from '../../../lib/learning/ownSurveys';
import { publicSurvey } from '../../../lib/learning/surveySettings';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { id: id('The survey\'s number') } } },
  GET: async (req, res) => {
    const { id: surveyId } = req.query;

    // The survey must be of one of the organisation's own curriculums
    const survey = await requireSurvey(req.db, surveyId, {
      curriculum: {
        select: { id: true, title: true }
      },
      triggerCourse: {
        select: { id: true, title: true }
      }
    });

    res.status(200).json({
      success: true,
      survey: publicSurvey(withoutOlderLinks(survey, ['triggerCourse']))
    });
  }
});
