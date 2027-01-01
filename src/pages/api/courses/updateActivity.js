import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { NotFoundError } from '../../../lib/errors/index.js';
import { isVersionLocked } from '../../../lib/utils/versionProtection';
import { LONG, STAYS, id, number, optional, text } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireActivity } from '../../../lib/learning/ownLearning';
import { readContentUrl } from '../../../lib/learning/activityLinks';
import { recordChange } from '../../../lib/learning/courseChange.js';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: id('The activity\'s number'),
        title: optional(text('The title'), { empty: STAYS }),
        summary: optional(text('The summary', { max: LONG })),
        content: optional(text('The notes', { max: LONG })),
        contentUrl: optional(text('The link', { max: LONG })),
        duration: optional(number('The duration', { min: 0, whole: true }), { empty: 0 }),
        activityType: optional(text('The type')),
      },
    },
  },
  PUT: async (req, res) => {
    const { id: activityId, contentUrl, ...sent } = req.body;

    // The activity must be in one of the organisation's own courses
    await requireActivity(prisma, subOrgIdsOf(req.orgContext), activityId);

    // Check if activity exists
    const existingActivity = await prisma.activities.findUnique({
      where: { id: activityId },
      include: {
        module: {
          select: {
            courseId: true,
            course: {
              select: { currentVersionId: true, version: true }
            }
          }
        }
      }
    });

    if (!existingActivity) throw new NotFoundError('Activity not found');

    // Check if the course's current version is locked
    if (existingActivity.module.course.currentVersionId) {
      const locked = await isVersionLocked(prisma, existingActivity.module.course.currentVersionId);
      if (locked) {
        return res.status(403).json({
          success: false,
          error: 'Version locked',
          message: `This course version (${existingActivity.module.course.version}) has participants who have started. Create a new draft version to make changes.`,
          requiresNewVersion: true,
          courseId: existingActivity.module.courseId
        });
      }
    }

    // What wasn't sent stays. A link is empty, http or https; an unchanged saved one is kept
    const updatedActivity = await prisma.activities.update({
      where: { id: activityId },
      data: { ...sent, contentUrl: readContentUrl(contentUrl, existingActivity.contentUrl) },
    });

    const { courseId } = existingActivity.module;
    const courseVersion = await recordChange(req, 'activity', courseId, existingActivity, updatedActivity);

    res.status(200).json({
      success: true,
      message: 'Activity updated successfully',
      activity: updatedActivity,
      courseId,
      courseVersion,
    });
  }
});
