import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import { requireSurvey, readTriggerCourseId } from '../../../lib/learning/ownSurveys';

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const {
      id,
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
    } = req.body || {};

    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Survey ID is required'
      });
    }

    // The survey must be of one of the organisation's own curriculums
    const ownIds = subOrgIdsOf(req.orgContext);
    const surveyId = readId(id, 'survey');
    await requireSurvey(prisma, ownIds, surveyId);

    if ((title !== undefined && typeof title !== 'string') || (description != null && typeof description !== 'string')) {
      throw new ValidationError('Invalid title or description');
    }

    // Build update data object with only provided fields
    const updateData = {
      updatedBy: req.orgContext.userId || null
    };

    if (title !== undefined) updateData.title = title.trim();
    if (description !== undefined) updateData.description = description?.trim() || null;
    if (surveyType !== undefined) updateData.surveyType = surveyType;
    if (provider !== undefined) updateData.provider = provider;
    if (providerConfig !== undefined) updateData.providerConfig = providerConfig;
    if (isRequired !== undefined) updateData.isRequired = isRequired;
    if (triggerCourseId !== undefined) updateData.triggerCourseId = await readTriggerCourseId(prisma, ownIds, triggerCourseId);
    if (customTriggerDays !== undefined) updateData.customTriggerDays = customTriggerDays ? parseInt(customTriggerDays) : null;
    if (status !== undefined) updateData.status = status;
    if (displayOrder !== undefined) updateData.displayOrder = parseInt(displayOrder);

    const survey = await prisma.curriculum_surveys.update({
      where: { id: surveyId },
      data: updateData,
      include: {
        triggerCourse: {
          select: { id: true, title: true }
        }
      }
    });

    res.status(200).json({
      success: true,
      message: 'Survey updated successfully',
      survey
    });
  }
});
