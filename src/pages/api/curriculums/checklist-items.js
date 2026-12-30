import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, requireCurriculum } from '../../../lib/learning/ownLearning';
import { requireOwnRecord } from '../../../lib/learning/ownRecords';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { curriculumId } = req.query;

    if (!curriculumId) {
      return res.status(400).json({ error: 'Curriculum ID is required' });
    }

    // The curriculum must be the organisation's own
    const parsedCurriculumId = readId(curriculumId, 'curriculum');
    await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), parsedCurriculumId);

    const checklistItems = await prisma.curriculum_checklist_items.findMany({
      where: {
        curriculumId: parsedCurriculumId
      },
      orderBy: [
        { itemOrder: 'asc' },
        { category: 'asc' },
        { createdAt: 'asc' }
      ]
    });

    res.status(200).json(checklistItems);
  },
  POST: async (req, res) => {
    const {
      curriculumId,
      title,
      description,
      category = 'trainer_prep',
      priority = 'medium',
      itemOrder
    } = req.body || {};

    if (!curriculumId || !title) {
      return res.status(400).json({ error: 'Curriculum ID and title are required' });
    }

    // The curriculum must be the organisation's own
    const parsedCurriculumId = readId(curriculumId, 'curriculum');
    await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), parsedCurriculumId);

    // If no order specified, get the max order and add 1
    let order = itemOrder;
    if (order === undefined || order === null) {
      const maxOrderItem = await prisma.curriculum_checklist_items.findFirst({
        where: { curriculumId: parsedCurriculumId },
        orderBy: { itemOrder: 'desc' }
      });
      order = maxOrderItem?.itemOrder ? maxOrderItem.itemOrder + 1 : 0;
    }

    const newItem = await prisma.curriculum_checklist_items.create({
      data: {
        curriculumId: parsedCurriculumId,
        title,
        description,
        category,
        priority,
        itemOrder: order,
        createdBy: req.orgContext.userId
      }
    });

    res.status(201).json(newItem);
  },
  PUT: async (req, res) => {
    const { id } = req.query;
    const {
      title,
      description,
      category,
      priority,
      itemOrder
    } = req.body || {};

    if (!id) {
      return res.status(400).json({ error: 'Item ID is required' });
    }

    // The item must be of one of the organisation's own curriculums
    const itemId = readId(id, 'item');
    await requireOwnRecord(prisma, 'curriculum_checklist_items', subOrgIdsOf(req.orgContext), itemId, 'Checklist item');

    const updatedItem = await prisma.curriculum_checklist_items.update({
      where: { id: itemId },
      data: {
        ...(title !== undefined && { title }),
        ...(description !== undefined && { description }),
        ...(category !== undefined && { category }),
        ...(priority !== undefined && { priority }),
        ...(itemOrder !== undefined && { itemOrder }),
        updatedBy: req.orgContext.userId,
        updatedAt: new Date()
      }
    });

    res.status(200).json(updatedItem);
  },
  DELETE: async (req, res) => {
    const { id } = req.query;

    if (!id) {
      return res.status(400).json({ error: 'Item ID is required' });
    }

    // The item must be of one of the organisation's own curriculums
    const itemId = readId(id, 'item');
    await requireOwnRecord(prisma, 'curriculum_checklist_items', subOrgIdsOf(req.orgContext), itemId, 'Checklist item');

    // This will cascade delete all progress records
    await prisma.curriculum_checklist_items.delete({
      where: { id: itemId }
    });

    res.status(200).json({ message: 'Checklist item deleted successfully' });
  }
});
