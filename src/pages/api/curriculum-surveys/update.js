import prisma from "../../../lib/prisma";
import { LONG, STAYS, anyRecord, id, number, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withOwn } from '../../../lib/prisma/tenancy.js';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';
import { requireSurvey, readTriggerCourseId } from '../../../lib/learning/ownSurveys';
import { readSettings, publicSettings, publicSurvey } from '../../../lib/learning/surveySettings';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: id('The survey\'s number'),
        title: optional(text('The title'), { empty: STAYS }),
        description: optional(text('The description', { max: LONG })),
        surveyType: optional(text('The kind of survey'), { empty: STAYS }),
        provider: optional(text('The provider'), { empty: STAYS }),
        providerConfig: optional(anyRecord('The settings of the form'), { empty: STAYS }), // read by readSettings, which has a limit of its own
        isRequired: optional(yesNo('Required'), { empty: STAYS }),
        triggerCourseId: optional(id('The course\'s number')),
        customTriggerDays: optional(number('The number of days', { whole: true })),
        status: optional(text('The status'), { empty: STAYS }),
        displayOrder: optional(number('The order', { whole: true })),
      },
    },
  },
  PUT: async (req, res) => {
    const {
      id: surveyId,
      title,
      description,
      surveyType,
      provider,
      providerConfig,
      isRequired,
      triggerCourseId,
      customTriggerDays,
      status,
      displayOrder
    } = req.body;

    // The survey must be of one of the organisation's own curriculums
    const ownIds = subOrgIdsOf(req.orgContext);
    const savedSurvey = await requireSurvey(prisma, ownIds, surveyId);

    // What isn't sent is undefined, and stays as it is
    const updateData = {
      title: title?.trim() || undefined,
      description: description && (description.trim() || null),
      surveyType,
      provider,
      isRequired,
      customTriggerDays: customTriggerDays === 0 ? null : customTriggerDays,
      status,
      displayOrder,
      updatedBy: req.orgContext.userId || null
    };

    // Settings: the form link must be http(s); a key left empty keeps the
    // stored one for the same provider and form, null clears it, and a key
    // is never kept for another provider
    const sameProvider = provider === undefined || provider === savedSurvey.provider;
    if (providerConfig !== undefined || !sameProvider) {
      const input = providerConfig !== undefined ? providerConfig : publicSettings(savedSurvey.providerConfig);
      updateData.providerConfig = readSettings(input, { saved: savedSurvey.providerConfig, sameProvider });
    }
    if (triggerCourseId !== undefined) {
      updateData.triggerCourseId = await readTriggerCourseId(prisma, ownIds, triggerCourseId, savedSurvey.triggerCourseId ?? null);
    }

    const survey = await prisma.curriculum_surveys.update({
      where: { id: surveyId },
      data: updateData,
      include: {
        triggerCourse: {
          select: { id: true, title: true, sub_organizationId: true }
        }
      }
    });

    res.status(200).json({
      success: true,
      message: 'Survey updated successfully',
      survey: publicSurvey(withOwn(survey, ['triggerCourse'], ownIds))
    });
  }
});
