import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId, requireCourse } from '../../../lib/learning/ownLearning';
import { requireOwnRecord } from '../../../lib/learning/ownRecords';

// An item's module: empty for none, else one of the item's course. On an
// update, a module equal to the saved one is kept as it is (an item of a
// copied course may still point at the original course's module).
async function readItemModuleId(value, courseId, savedModuleId = undefined) {
  if (value === undefined || value === null || value === '' || value === 0) return null;
  const moduleId = readId(value, 'module');
  if (savedModuleId !== undefined && moduleId === savedModuleId) return moduleId;
  const module = await prisma.modules.findFirst({ where: { id: moduleId, courseId }, select: { id: true } });
  if (!module) throw new NotFoundError('Module not found');
  return moduleId;
}

// GET - Fetch checklist items for a course
async function getChecklistItems(req, res) {
  const { courseId } = req.query;

  if (!courseId) {
    return res.status(400).json({ error: 'Course ID is required' });
  }

  // The course must be the organisation's own
  const parsedCourseId = readId(courseId, 'course');
  await requireCourse(prisma, subOrgIdsOf(req.orgContext), parsedCourseId);

  const checklistItems = await prisma.course_checklist_items.findMany({
    where: {
      courseId: parsedCourseId
    },
    include: {
      module: {
        select: {
          id: true,
          title: true
        }
      }
    },
    orderBy: [
      { category: 'asc' },
      { itemOrder: 'asc' },
      { createdAt: 'asc' }
    ]
  });

  res.status(200).json(checklistItems);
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
  } = req.body || {};

  if (!courseId || !title) {
    return res.status(400).json({ error: 'Course ID and title are required' });
  }

  // The course must be the organisation's own
  const parsedCourseId = readId(courseId, 'course');
  await requireCourse(prisma, subOrgIdsOf(req.orgContext), parsedCourseId);

  const newItem = await prisma.course_checklist_items.create({
    data: {
      courseId: parsedCourseId,
      title,
      description,
      category,
      priority,
      moduleId: await readItemModuleId(moduleId, parsedCourseId),
      itemOrder,
      participantOnly,
      createdBy: req.orgContext.userId
    },
    include: {
      module: {
        select: {
          id: true,
          title: true
        }
      }
    }
  });

  res.status(201).json(newItem);
}

// PUT - Update checklist item
async function updateChecklistItem(req, res) {
  const { id } = req.query;
  const {
    title,
    description,
    category,
    priority,
    moduleId,
    itemOrder,
    participantOnly
  } = req.body || {};

  if (!id) {
    return res.status(400).json({ error: 'Item ID is required' });
  }

  // The item must be of one of the organisation's own courses
  const itemId = readId(id, 'item');
  const existingItem = await requireOwnRecord(prisma, 'course_checklist_items', subOrgIdsOf(req.orgContext), itemId, 'Checklist item');

  const updatedItem = await prisma.course_checklist_items.update({
    where: { id: itemId },
    data: {
      title,
      description,
      category,
      priority,
      // Not sent: the module is left as it is; null or empty clears it
      moduleId: moduleId === undefined ? undefined : await readItemModuleId(moduleId, existingItem.courseId, existingItem.moduleId),
      itemOrder,
      participantOnly,
      updatedBy: req.orgContext.userId,
      updatedAt: new Date()
    },
    include: {
      module: {
        select: {
          id: true,
          title: true
        }
      }
    }
  });

  res.status(200).json(updatedItem);
}

// DELETE - Delete checklist item
async function deleteChecklistItem(req, res) {
  const { id } = req.query;

  if (!id) {
    return res.status(400).json({ error: 'Item ID is required' });
  }

  // The item must be of one of the organisation's own courses
  const itemId = readId(id, 'item');
  await requireOwnRecord(prisma, 'course_checklist_items', subOrgIdsOf(req.orgContext), itemId, 'Checklist item');

  await prisma.course_checklist_items.delete({
    where: { id: itemId }
  });

  res.status(200).json({ message: 'Checklist item deleted successfully' });
}

export default createHandler({
  scope: 'org',
  GET: getChecklistItems,
  POST: createChecklistItem,
  PUT: updateChecklistItem,
  DELETE: deleteChecklistItem
});
