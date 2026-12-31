import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { ownOrNull } from '../../../lib/prisma/tenancy.js';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import { requireSurvey } from '../../../lib/learning/ownSurveys';
import { publicSurvey } from '../../../lib/learning/surveySettings';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { id } = req.query;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Survey ID is required'
      });
    }

    // The survey must be of one of the organisation's own curriculums
    const survey = await requireSurvey(prisma, subOrgIdsOf(req.orgContext), readId(id, 'survey'), {
      curriculum: {
        select: { id: true, title: true }
      },
      triggerCourse: {
        select: { id: true, title: true, sub_organizationId: true }
      }
    });

    res.status(200).json({
      success: true,
      survey: publicSurvey({ ...survey, triggerCourse: ownOrNull(survey.triggerCourse, subOrgIdsOf(req.orgContext)) })
    });
  }
});
