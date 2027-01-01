import prisma from "../../../lib/prisma";
import { LONG, STAYS, anyRecord, id, number, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, requireCurriculum } from '../../../lib/learning/ownLearning';
import { readTriggerCourseId } from '../../../lib/learning/ownSurveys';
import { readSettings, publicSurvey } from '../../../lib/learning/surveySettings';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        curriculumId: id('The curriculum\'s number'),
        title: text('The title'),
        description: optional(text('The description', { max: LONG })),
        surveyType: optional(text('The kind of survey'), { empty: STAYS }),
        provider: text('The provider'),
        providerConfig: anyRecord('The settings of the form'), // read by readSettings, which has a limit of its own
        isRequired: optional(yesNo('Required'), { empty: STAYS }),
        triggerCourseId: optional(id('The course\'s number')),
        customTriggerDays: optional(number('The number of days', { whole: true })),
        status: optional(text('The status'), { empty: STAYS }),
      },
    },
  },
  POST: async (req, res) => {
    const {
      curriculumId,
      title,
      description,
      surveyType = 'post_training',
      provider,
      providerConfig,
      isRequired = true,
      triggerCourseId,
      customTriggerDays,
      status
    } = req.body;

    if (!title.trim()) throw new ValidationError('The title is missing');

    // The form link must be http(s); a provider key is kept on the server
    const settings = readSettings(providerConfig);

    // The curriculum, and the trigger course if any, must be the organisation's own
    const ownIds = subOrgIdsOf(req.orgContext);
    await requireCurriculum(prisma, ownIds, curriculumId);
    const ownTriggerCourseId = await readTriggerCourseId(prisma, ownIds, triggerCourseId);

    // Get next display order
    const maxOrderSurvey = await prisma.curriculum_surveys.findFirst({
      where: { curriculumId },
      orderBy: { displayOrder: 'desc' }
    });
    const displayOrder = (maxOrderSurvey?.displayOrder || 0) + 1;

    const survey = await prisma.curriculum_surveys.create({
      data: {
        curriculumId,
        title: title.trim(),
        description: description?.trim() || null,
        surveyType,
        provider,
        providerConfig: settings,
        isRequired,
        triggerCourseId: ownTriggerCourseId,
        customTriggerDays: customTriggerDays || null,
        status,
        displayOrder,
        createdBy: req.orgContext.userId || 'system'
      },
      include: {
        triggerCourse: {
          select: { id: true, title: true }
        }
      }
    });

    res.status(201).json({
      success: true,
      message: 'Survey created successfully',
      survey: publicSurvey(survey)
    });
  }
});
