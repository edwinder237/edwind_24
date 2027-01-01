import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { VERSION_OF_COURSE, lockedVersion } from '../../../lib/utils/versionProtection';
import { LONG, STAYS, id, number, optional, text } from '../../../lib/api/accepts.js';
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
    const existingActivity = await req.db.activities.findUnique({
      where: { id: activityId },
      include: { module: { select: { courseId: true, course: { select: VERSION_OF_COURSE } } } }
    });
    if (!existingActivity) throw new NotFoundError('Activity not found');

    const { courseId, course } = existingActivity.module;
    const locked = await lockedVersion(req.db, courseId, course);
    if (locked) return res.status(403).json(locked);

    // What wasn't sent stays. A link is empty, http or https; an unchanged saved one is kept
    const updatedActivity = await req.db.activities.update({
      where: { id: activityId },
      data: { ...sent, contentUrl: readContentUrl(contentUrl, existingActivity.contentUrl) },
    });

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
