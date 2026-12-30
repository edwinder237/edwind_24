import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import { requireSurvey } from '../../../lib/learning/ownSurveys';

export default createHandler({
  scope: 'org',
  DELETE: async (req, res) => {
    const { id } = req.body || {};

    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Survey ID is required'
      });
    }

    // The survey must be of one of the organisation's own curriculums
    const surveyId = readId(id, 'survey');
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
