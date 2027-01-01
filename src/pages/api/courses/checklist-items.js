import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { LONG, STAYS, id, number, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { requireCourse } from '../../../lib/learning/ownLearning';
import { requireOwnRecord } from '../../../lib/learning/ownRecords';
import { withoutOlderLinks } from '../../../lib/prisma/olderLinks.js';

const ITEM_MODULE = Object.freeze({ select: { id: true, title: true } });
/** An item of a copied course may still point at the original course's module: shown when that is the organisation's own */
const shown = (item) => withoutOlderLinks(item, ['module']);

async function requireItemModule(db, moduleId, courseId) {
  const module = await db.modules.findFirst({ where: { id: moduleId, courseId }, select: { id: true } });
  if (!module) throw new NotFoundError('Module not found');
}

/** The module an item gets, or undefined when the saved one stays: what wasn't sent, and what was sent back as it is shown */
async function changedModule(db, moduleId, { courseId, moduleId: savedModuleId }) {
  if (moduleId === undefined || moduleId === savedModuleId) return undefined;
  if (moduleId) {
    await requireItemModule(db, moduleId, courseId);
    return moduleId;
  }
  // One that isn't shown comes back empty: that is not a change
  const isHidden = savedModuleId && !(await db.modules.findFirst({ where: { id: savedModuleId }, select: { id: true } }));
  return isHidden ? undefined : null;
}

// GET - Fetch checklist items for a course
async function getChecklistItems(req, res) {
  const { courseId } = req.query;

  // The course must be the organisation's own
  await requireCourse(req.db, courseId);

  const checklistItems = await req.db.course_checklist_items.findMany({
    where: {
      courseId
    },
    include: {
      module: ITEM_MODULE
    },
    orderBy: [
      { category: 'asc' },
      { itemOrder: 'asc' },
      { createdAt: 'asc' }
    ]
  });

  res.status(200).json(checklistItems.map(shown));
}

// POST - Create new checklist item
async function createChecklistItem(req, res) {
  const {
    courseId,
    title,
    description,
    category = 'general',
    priority = 'medium',
    moduleId,
    itemOrder,
    participantOnly = false
  } = req.body;

  // The course must be the organisation's own
  await requireCourse(req.db, courseId);
  if (moduleId) await requireItemModule(req.db, moduleId, courseId);

  const newItem = await req.db.course_checklist_items.create({
    data: {
      courseId,
      title,
      description,
      category,
      priority,
      moduleId: moduleId || null,
      itemOrder,
      participantOnly,
      createdBy: req.orgContext.userId
    },
    include: {
      module: ITEM_MODULE
    }
  });

  res.status(201).json(shown(newItem));
}

// PUT - Update checklist item
async function updateChecklistItem(req, res) {
  const { id: itemId } = req.query;
  const {
    title,
    description,
    category,
    priority,
    moduleId,
    itemOrder,
    participantOnly
  } = req.body;

  // The item must be of one of the organisation's own courses
  const existingItem = await requireOwnRecord(req.db, 'course_checklist_items', itemId, 'Checklist item');

  const updatedItem = await req.db.course_checklist_items.update({
    where: { id: itemId },
    data: {
      title,
      description,
      category,
      priority,
      moduleId: await changedModule(req.db, moduleId, existingItem),
      itemOrder,
      participantOnly,
      updatedBy: req.orgContext.userId,
      updatedAt: new Date()
    },
    include: {
      module: ITEM_MODULE
    }
  });

  res.status(200).json(shown(updatedItem));
}

// DELETE - Delete checklist item
async function deleteChecklistItem(req, res) {
  const { id: itemId } = req.query;

  // The item must be of one of the organisation's own courses
  await requireOwnRecord(req.db, 'course_checklist_items', itemId, 'Checklist item');

  await req.db.course_checklist_items.delete({
    where: { id: itemId }
  });

  res.status(200).json({ message: 'Checklist item deleted successfully' });
}

/** What the window of an item has, besides its title */
const ITEM = {
  description: optional(text('The description', { max: LONG })),
  category: optional(text('The category'), { empty: STAYS }),
  priority: optional(text('The priority'), { empty: STAYS }),
  moduleId: optional(id('The module\'s number')),
  itemOrder: optional(number('The order', { whole: true })),
  participantOnly: optional(yesNo('For participants only'), { empty: STAYS }),
};

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { courseId: id('The course\'s number') } },
    POST: { body: { courseId: id('The course\'s number'), title: text('The title'), ...ITEM } },
    PUT: { query: { id: id('The item\'s number') }, body: { title: optional(text('The title'), { empty: STAYS }), ...ITEM } },
    DELETE: { query: { id: id('The item\'s number') } },
  },
  GET: getChecklistItems,
  POST: createChecklistItem,
  PUT: updateChecklistItem,
  DELETE: deleteChecklistItem
});
