import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId, requireCurriculum } from '../../../lib/learning/ownLearning';
import { readTriggerCourseId } from '../../../lib/learning/ownSurveys';
import { readSettings, publicSurvey } from '../../../lib/learning/surveySettings';

export default createHandler({
  scope: 'org',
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
      customTriggerDays
    } = req.body || {};

    // Validation
    if (!curriculumId || !title || !provider || !providerConfig) {
      return res.status(400).json({
        success: false,
        message: 'Curriculum ID, title, provider, and providerConfig are required'
      });
    }

    // Validate providerConfig has formUrl
    if (!providerConfig?.formUrl) {
      return res.status(400).json({
        success: false,
        message: 'Provider configuration must include formUrl'
      });
    }

    if (typeof title !== 'string' || (description != null && typeof description !== 'string')) {
      throw new ValidationError('Invalid title or description');
    }

    // The form link must be http(s); a provider key is kept on the server
    const settings = readSettings(providerConfig);

    // The curriculum, and the trigger course if any, must be the organisation's own
    const ownIds = subOrgIdsOf(req.orgContext);
    const parsedCurriculumId = readId(curriculumId, 'curriculum');
    await requireCurriculum(prisma, ownIds, parsedCurriculumId);
    const parsedTriggerCourseId = await readTriggerCourseId(prisma, ownIds, triggerCourseId);

    // Get next display order
    const maxOrderSurvey = await prisma.curriculum_surveys.findFirst({
      where: { curriculumId: parsedCurriculumId },
      orderBy: { displayOrder: 'desc' }
    });
    const displayOrder = (maxOrderSurvey?.displayOrder || 0) + 1;

    const survey = await prisma.curriculum_surveys.create({
      data: {
        curriculumId: parsedCurriculumId,
        title: title.trim(),
        description: description?.trim() || null,
        surveyType,
        provider,
        providerConfig: settings,
        isRequired,
        triggerCourseId: parsedTriggerCourseId,
        customTriggerDays: customTriggerDays ? parseInt(customTriggerDays) : null,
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
