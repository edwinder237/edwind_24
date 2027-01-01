import { createHandler } from '../../../lib/api/createHandler';
import { VERSION_OF_COURSE, lockedVersion } from '../../../lib/utils/versionProtection';
import { LONG, STAYS, anyRecord, id, number, optional, recordOf, text, yesNo } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { recordNew } from '../../../lib/learning/courseChange.js';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        module: recordOf('The module', {
          courseId: id('the number of its course'),
          title: text('its title'),
          summary: optional(text('its summary', { max: LONG })),
          content: optional(text('its content', { max: LONG })),
          // The editor's
          JSONContent: optional(anyRecord('its content')),
          duration: optional(number('its duration', { min: 0, whole: true })),
          published: optional(yesNo('whether it is published'), { empty: STAYS }),
          moduleStatus: optional(text('its status')),
          backgroundImg: optional(text('its picture', { max: 1_000_000 })),
          moduleOrder: optional(number('its place in the course', { min: 0, whole: true })),
        }),
      },
    },
  },
  POST: async (req, res) => {
    const { module } = req.body;
    const { courseId } = module;

    // The module goes into one of the organisation's own courses
    const course = await req.db.courses.findUnique({ where: { id: courseId }, select: VERSION_OF_COURSE });
    if (!course) throw new NotFoundError('Course not found');

    const locked = await lockedVersion(req.db, courseId, course);
    if (locked) return res.status(403).json(locked);

    const moduleData = {
      title: module.title,
      summary: module.summary || 'Sample Summary',
      content: module.content || 'Sample Content',
      JSONContent: module.JSONContent ?? {},
      customDuration: module.duration || null,
      published: module.published ?? true,
      moduleStatus: module.moduleStatus || 'active',
      backgroundImg: module.backgroundImg || null,
      courseId,
      moduleOrder: module.moduleOrder || 1,
    };

    const newModule = await req.db.modules.create({ data: moduleData });
    await recordNew(req, 'module', courseId, newModule);

    res.status(200).json({
      success: true,
      message: 'Module created and saved to database',
      module: newModule,
      courseVersion: course.version,
    });
  }
});
