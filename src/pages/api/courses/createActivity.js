import { createHandler } from '../../../lib/api/createHandler';
import { VERSION_OF_COURSE, lockedVersion } from '../../../lib/utils/versionProtection';
import { NotFoundError } from '../../../lib/errors/index.js';
import { LONG, id, number, optional, text } from '../../../lib/api/accepts.js';
import { recordNew } from '../../../lib/learning/courseChange.js';
import { placeAtTheEnd } from '../../../lib/learning/places.js';
import { readContentUrl } from '../../../lib/learning/activityLinks';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        moduleId: id('The module\'s number'),
        title: text('The title'),
        summary: optional(text('The summary', { max: LONG })),
        content: optional(text('The notes', { max: LONG })),
        contentUrl: optional(text('The link', { max: LONG })),
        duration: optional(number('The duration', { min: 0, whole: true })),
        activityType: optional(text('The type')),
        activityCategory: optional(text('The category')),
        activityStatus: optional(text('The status')),
      },
    },
  },
  POST: async (req, res) => {
    const { moduleId, title, summary, content, contentUrl, duration, activityType, activityCategory, activityStatus } = req.body;

    // Only empty, http or https links
    const link = readContentUrl(contentUrl, undefined);

    // The activity goes into a module of one of the organisation's own courses
    const module = await req.db.modules.findUnique({ where: { id: moduleId }, select: { courseId: true, course: { select: VERSION_OF_COURSE } } });
    if (!module) throw new NotFoundError('Module not found');

    const { courseId, course } = module;
    const locked = await lockedVersion(req.db, courseId, course);
    if (locked) return res.status(403).json(locked);

    // The activity, at the end of its module
    const activity = await req.db.$transaction(async (tx) => tx.activities.create({
      data: {
        title,
        summary,
        content,
        contentUrl: link || '',
        duration: duration || null,
        activityType: activityType ?? 'exercise',
        activityCategory: activityCategory ?? 'practice',
        activityStatus: activityStatus ?? 'draft',
        moduleId,
        ActivityOrder: await placeAtTheEnd(tx.activities, 'ActivityOrder', { moduleId }),
        published: false,
        createdAt: new Date(),
        lastUpdated: new Date(),
      },
    }));

    await recordNew(req, 'activity', courseId, activity);

    res.status(201).json({
      success: true,
      message: 'Activity created successfully',
      activity,
      courseId,
      courseVersion: course.version,
    });
  }
});
