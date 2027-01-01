import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { LONG, STAYS, id, number, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';
import { ownContent } from '../../../lib/prisma/tenancy.js';
import { ITEM_MODULE, requireOwnRecord, withOwnModule } from '../../../lib/learning/ownRecords';

// An item's module: empty for none, else one of the item's course. On an
// update, a module equal to the saved one is kept as it is (an item of a
// copied course may still point at the original course's module).
// Such a module isn't shown, so the form sends it back empty: that is not a change.
async function ownItemModuleId(moduleId, courseId, savedModuleId = undefined, ownIds = []) {
  if (!moduleId) {
    const isHidden = savedModuleId && !(await prisma.modules.findFirst({ where: { id: savedModuleId, course: ownContent(ownIds) }, select: { id: true } }));
    return isHidden ? savedModuleId : null;
  }
  if (savedModuleId !== undefined && moduleId === savedModuleId) return moduleId;
  const module = await prisma.modules.findFirst({ where: { id: moduleId, courseId }, select: { id: true } });
  if (!module) throw new NotFoundError('Module not found');
  return moduleId;
}

// GET - Fetch checklist items for a course
async function getChecklistItems(req, res) {
  const { courseId } = req.query;

  // The course must be the organisation's own
  await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

  const checklistItems = await prisma.course_checklist_items.findMany({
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

  res.status(200).json(checklistItems.map((item) => withOwnModule(item, subOrgIdsOf(req.orgContext))));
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
  await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

  const newItem = await prisma.course_checklist_items.create({
    data: {
      courseId,
      title,
      description,
      category,
      priority,
      moduleId: await ownItemModuleId(moduleId, courseId),
      itemOrder,
      participantOnly,
      createdBy: req.orgContext.userId
    },
    include: {
      module: ITEM_MODULE
    }
  });

  res.status(201).json(withOwnModule(newItem, subOrgIdsOf(req.orgContext)));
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
  const existingItem = await requireOwnRecord(prisma, 'course_checklist_items', subOrgIdsOf(req.orgContext), itemId, 'Checklist item');

  const updatedItem = await prisma.course_checklist_items.update({
    where: { id: itemId },
    data: {
      title,
      description,
      category,
      priority,
      // Not sent: the module is left as it is; null or empty clears it
      moduleId: moduleId === undefined ? undefined : await ownItemModuleId(moduleId, existingItem.courseId, existingItem.moduleId, subOrgIdsOf(req.orgContext)),
      itemOrder,
      participantOnly,
      updatedBy: req.orgContext.userId,
      updatedAt: new Date()
    },
    include: {
      module: ITEM_MODULE
    }
  });

  res.status(200).json(withOwnModule(updatedItem, subOrgIdsOf(req.orgContext)));
}

// DELETE - Delete checklist item
async function deleteChecklistItem(req, res) {
  const { id: itemId } = req.query;

  // The item must be of one of the organisation's own courses
  await requireOwnRecord(prisma, 'course_checklist_items', subOrgIdsOf(req.orgContext), itemId, 'Checklist item');

  await prisma.course_checklist_items.delete({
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
