import { createHandler } from '../../../lib/api/createHandler';
import { VERSION_OF_COURSE, lockedVersion } from '../../../lib/utils/versionProtection';
import { LONG, STAYS, id, number, optional, recordOf, text, yesNo } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { recordChange } from '../../../lib/learning/courseChange.js';

const accepts = {
  body: {
    moduleId: id('The module\'s number'),
    // The screen sends the module whole, as it saw it last. Its place, its level and the editor's content have routes
    // of their own, and aren't taken from here: a new title would bring back older ones
    editedModule: recordOf('The module', {
      title: optional(text('its title'), { empty: STAYS }),
      summary: optional(text('its summary', { max: LONG })),
      content: optional(text('its content', { max: LONG })),
      duration: optional(number('its duration', { whole: true })),
      customDuration: optional(number('its own duration', { whole: true })),
      moduleStatus: optional(text('its status')),
      backgroundImg: optional(text('its picture', { max: 1_000_000 })),
      published: optional(yesNo('whether it is published'), { empty: STAYS }),
    }),
  },
};

const handler = async (req, res) => {
  const { moduleId } = req.body;
  const updateData = { ...req.body.editedModule };

  // The module must be in one of the organisation's own courses
  const module = await req.db.modules.findUnique({ where: { id: moduleId }, include: { course: { select: VERSION_OF_COURSE } } });
  if (!module) throw new NotFoundError('Module not found');

  const { course, ...existingModule } = module;
  const { courseId } = existingModule;
  const locked = await lockedVersion(req.db, courseId, course);
  if (locked) return res.status(403).json(locked);

  const updatedModule = await req.db.modules.update({
    where: { id: moduleId },
    data: updateData,
  });

  const courseVersion = await recordChange(req, 'module', courseId, existingModule, updatedModule);

  res.status(200).json({
    success: true,
    message: 'Module updated and saved to database',
    module: updatedModule,
    courseVersion,
  });
};

export default createHandler({
  scope: 'org',
  accepts: { PUT: accepts, POST: accepts },
  PUT: handler,
  POST: handler
});
