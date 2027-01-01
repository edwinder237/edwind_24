import prisma from "../../../lib/prisma";
import { LONG, STAYS, id, number, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, requireCurriculum } from '../../../lib/learning/ownLearning';
import { requireOwnRecord } from '../../../lib/learning/ownRecords';

/** What the window of an item has, besides its title */
const ITEM = {
  description: optional(text('The description', { max: LONG })),
  category: optional(text('The category'), { empty: STAYS }),
  priority: optional(text('The priority'), { empty: STAYS }),
  itemOrder: optional(number('The order', { whole: true })),
};

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { curriculumId: id('The curriculum\'s number') } },
    POST: { body: { curriculumId: id('The curriculum\'s number'), title: text('The title'), ...ITEM } },
    PUT: { query: { id: id('The item\'s number') }, body: { title: optional(text('The title'), { empty: STAYS }), ...ITEM } },
    DELETE: { query: { id: id('The item\'s number') } },
  },
  GET: async (req, res) => {
    const { curriculumId } = req.query;

    // The curriculum must be the organisation's own
    await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), curriculumId);

    const checklistItems = await prisma.curriculum_checklist_items.findMany({
      where: {
        curriculumId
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
    } = req.body;

    // The curriculum must be the organisation's own
    await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), curriculumId);

    // If no order specified, get the max order and add 1
    let order = itemOrder;
    if (order === undefined || order === null) {
      const maxOrderItem = await prisma.curriculum_checklist_items.findFirst({
        where: { curriculumId },
        orderBy: { itemOrder: 'desc' }
      });
      order = maxOrderItem?.itemOrder ? maxOrderItem.itemOrder + 1 : 0;
    }

    const newItem = await prisma.curriculum_checklist_items.create({
      data: {
        curriculumId,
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
    const { id: itemId } = req.query;
    const {
      title,
      description,
      category,
      priority,
      itemOrder
    } = req.body;

    // The item must be of one of the organisation's own curriculums
    await requireOwnRecord(prisma, 'curriculum_checklist_items', subOrgIdsOf(req.orgContext), itemId, 'Checklist item');

    const updatedItem = await prisma.curriculum_checklist_items.update({
      where: { id: itemId },
      data: {
        title,
        description,
        category,
        priority,
        itemOrder,
        updatedBy: req.orgContext.userId,
        updatedAt: new Date()
      }
    });

    res.status(200).json(updatedItem);
  },
  DELETE: async (req, res) => {
    const { id: itemId } = req.query;

    // The item must be of one of the organisation's own curriculums
    await requireOwnRecord(prisma, 'curriculum_checklist_items', subOrgIdsOf(req.orgContext), itemId, 'Checklist item');

    // This will cascade delete all progress records
    await prisma.curriculum_checklist_items.delete({
      where: { id: itemId }
    });

    res.status(200).json({ message: 'Checklist item deleted successfully' });
  }
});
