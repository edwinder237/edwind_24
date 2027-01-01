import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { VERSION_OF_COURSE, lockedVersion } from '../../../lib/utils/versionProtection';
import { id } from '../../../lib/api/accepts.js';
import { recordRemoval } from '../../../lib/learning/courseChange.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { query: { id: id('The activity\'s number') } } },
  DELETE: async (req, res) => {
    const { id: activityId } = req.query;

    // The activity must be in one of the organisation's own courses
    const existingActivity = await req.db.activities.findUnique({
      where: { id: activityId },
      include: { module: { select: { courseId: true, course: { select: VERSION_OF_COURSE } } } }
    });
    if (!existingActivity) throw new NotFoundError('Activity not found');

    const { courseId, course } = existingActivity.module;
    const locked = await lockedVersion(req.db, courseId, course);
    if (locked) return res.status(403).json(locked);

    await req.db.activities.delete({ where: { id: activityId } });
    const courseVersion = await recordRemoval(req, 'activity', courseId, existingActivity);

    res.status(200).json({
      success: true,
      message: 'Activity deleted successfully',
      deletedActivityId: activityId,
      courseId,
      courseVersion,
    });
  }
});
