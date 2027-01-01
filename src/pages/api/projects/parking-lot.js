import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { LONG, STAYS, id, listOf, oneOf, optional, recordOf, text } from '../../../lib/api/accepts.js';
import { requireProject } from '../../../lib/api/orgGuards.js';

const ofProject = { projectId: id('The project\'s number') };
const oneItem = { ...ofProject, id: id('The item\'s number') };

const type = oneOf('The kind', ['issue', 'question']);
const priority = oneOf('The priority', ['low', 'medium', 'high']);
const title = text('The title');
const texts = {
  description: optional(text('The description', { max: LONG })),
  reportedBy: optional(text('Who reported it')),
  notes: optional(text('The notes', { max: LONG }))
};
const newItem = { type: optional(type), priority: optional(priority), title, ...texts };

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: ofProject },
    // Several items, or one: in a record of its own or as the fields themselves
    POST: {
      query: ofProject,
      body: {
        ...newItem,
        title: optional(title),
        item: optional(recordOf('The item', newItem)),
        items: optional(listOf('The list of items', recordOf('an item', newItem)))
      }
    },
    PUT: {
      query: oneItem,
      body: {
        ...texts,
        type: optional(type, { empty: STAYS }),
        priority: optional(priority, { empty: STAYS }),
        title: optional(title, { empty: STAYS }),
        status: optional(oneOf('The state', ['open', 'in_progress', 'resolved']), { empty: STAYS })
      }
    },
    DELETE: { query: oneItem }
  },

  GET: async (req, res) => {
    const { projectId } = req.query;

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Fetch all parking lot items for a project
    const items = await prisma.parking_lot_items.findMany({
      where: {
        projectId: project.id
      },
      orderBy: [
        { status: 'asc' }, // open first, then in_progress, then resolved
        { createdAt: 'desc' }
      ]
    });

    return res.status(200).json(items);
  },

  POST: async (req, res) => {
    const { projectId } = req.query;

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Create new parking lot item(s)
    const { items: newItems, item: singleItem } = req.body;

    // Handle bulk create (multiple items)
    if (newItems) {
      const createdItems = await prisma.parking_lot_items.createMany({
        data: newItems.map(item => ({
          projectId: project.id,
          type: item.type || 'issue',
          title: item.title,
          description: item.description || null,
          priority: item.priority || 'medium',
          status: 'open',
          reportedDate: new Date(),
          reportedBy: item.reportedBy || null,
          notes: item.notes || null,
          createdBy: req.orgContext.userId
        }))
      });

      // Fetch the created items to return them
      const allItems = await prisma.parking_lot_items.findMany({
        where: {
          projectId: project.id
        },
        orderBy: [
          { status: 'asc' },
          { createdAt: 'desc' }
        ]
      });

      return res.status(201).json({
        message: `${createdItems.count} items created successfully`,
        items: allItems
      });
    }

    // Handle single item create
    if (singleItem || req.body.title) {
      const itemData = singleItem || req.body;

      const createdItem = await prisma.parking_lot_items.create({
        data: {
          projectId: project.id,
          type: itemData.type || 'issue',
          title: itemData.title,
          description: itemData.description || null,
          priority: itemData.priority || 'medium',
          status: 'open',
          reportedDate: new Date(),
          reportedBy: itemData.reportedBy || null,
          notes: itemData.notes || null,
          createdBy: req.orgContext.userId
        }
      });

      return res.status(201).json(createdItem);
    }

    return res.status(400).json({ error: 'No item data provided' });
  },

  PUT: async (req, res) => {
    const { projectId, id } = req.query;

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // The item must be one of this project's
    const item = await prisma.parking_lot_items.findFirst({
      where: { id, projectId: project.id },
      select: { id: true }
    });

    if (!item) {
      return res.status(404).json({ error: 'Item not found' });
    }

    const { type, title, description, priority, status, reportedBy, notes } = req.body;
    const updatedItem = await prisma.parking_lot_items.update({
      where: {
        id: item.id
      },
      data: {
        type,
        title,
        description,
        priority,
        status,
        reportedBy,
        notes,
        // The day on which it was solved goes with its state
        ...(status && { solvedDate: status === 'resolved' ? new Date() : null }),
        updatedBy: req.orgContext.userId
      }
    });

    return res.status(200).json(updatedItem);
  },

  DELETE: async (req, res) => {
    const { projectId, id } = req.query;

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // The item must be one of this project's
    const item = await prisma.parking_lot_items.findFirst({
      where: { id, projectId: project.id },
      select: { id: true }
    });

    if (!item) {
      return res.status(404).json({ error: 'Item not found' });
    }

    await prisma.parking_lot_items.delete({
      where: {
        id: item.id
      }
    });

    return res.status(200).json({ message: 'Item deleted successfully' });
  }
});
