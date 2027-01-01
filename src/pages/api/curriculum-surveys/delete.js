import prisma from "../../../lib/prisma";
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';
import { requireSurvey } from '../../../lib/learning/ownSurveys';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { body: { id: id('The survey\'s number') } } },
  DELETE: async (req, res) => {
    const { id: surveyId } = req.body;

    // The survey must be of one of the organisation's own curriculums
    await requireSurvey(prisma, subOrgIdsOf(req.orgContext), surveyId);

    // Soft delete - set isActive to false
    await prisma.curriculum_surveys.update({
      where: { id: surveyId },
      data: { isActive: false }
    });

    res.status(200).json({
      success: true,
      message: 'Survey deleted successfully'
    });
  }
});
