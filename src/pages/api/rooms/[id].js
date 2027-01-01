import { createHandler } from '../../../lib/api/createHandler';
import { readAmount, requireId } from '../../../lib/api/requestFields.js';
import prisma from '../../../lib/prisma';
import { listToSave, neededToSave, textToSave } from '../../../lib/api/partialUpdate.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { orgContext } = req;
    const roomId = requireId(req.query.id, 'The room\'s number');

    // Verify room belongs to a training recipient in user's sub-organizations
    const room = await prisma.rooms.findFirst({
      where: {
        id: roomId,
        training_recipient: {
          sub_organizationId: { in: orgContext.subOrganizationIds }
        }
      },
      include: {
        training_recipient: {
          select: { id: true, name: true }
        }
      }
    });

    if (!room) {
      return res.status(404).json({ error: 'Room not found' });
    }

    return res.json(room);
  },
  PUT: async (req, res) => {
    const { orgContext } = req;
    const roomId = requireId(req.query.id, 'The room\'s number');

    // Verify room belongs to a training recipient in user's sub-organizations
    const room = await prisma.rooms.findFirst({
      where: {
        id: roomId,
        training_recipient: {
          sub_organizationId: { in: orgContext.subOrganizationIds }
        }
      },
      include: {
        training_recipient: {
          select: { id: true, name: true }
        }
      }
    });

    if (!room) {
      return res.status(404).json({ error: 'Room not found' });
    }

    const { name, location, capacity, type, roomType, status, equipment, notes } = req.body;

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Room name is required' });
    }

    const seats = readAmount(capacity, 'The capacity');
    const trainingRecipientId = req.body.trainingRecipientId ? requireId(req.body.trainingRecipientId, 'The training recipient\'s number') : room.trainingRecipientId;

    // If changing training recipient, verify access
    if (trainingRecipientId !== room.trainingRecipientId) {
      const newRecipient = await prisma.training_recipients.findFirst({
        where: {
          id: trainingRecipientId,
          sub_organizationId: { in: orgContext.subOrganizationIds }
        }
      });
      if (!newRecipient) {
        return res.status(403).json({ error: 'Invalid training recipient' });
      }
    }

    const updated = await prisma.rooms.update({
      where: { id: roomId },
      data: {
        name: name.trim(),
        location: textToSave(location),
        capacity: capacity === undefined ? undefined : Math.trunc(seats) || null,
        type: neededToSave(type),
        roomType: neededToSave(roomType),
        status: neededToSave(status),
        equipment: listToSave(equipment),
        notes: textToSave(notes),
        trainingRecipientId,
        updatedBy: orgContext.userId
      },
      include: {
        training_recipient: {
          select: { id: true, name: true }
        }
      }
    });
    return res.json(updated);
  },
  DELETE: async (req, res) => {
    const { orgContext } = req;
    const roomId = requireId(req.query.id, 'The room\'s number');

    // Verify room belongs to a training recipient in user's sub-organizations
    const room = await prisma.rooms.findFirst({
      where: {
        id: roomId,
        training_recipient: {
          sub_organizationId: { in: orgContext.subOrganizationIds }
        }
      }
    });

    if (!room) {
      return res.status(404).json({ error: 'Room not found' });
    }

    await prisma.rooms.update({
      where: { id: roomId },
      data: {
        isActive: false,
        updatedBy: orgContext.userId
      }
    });
    return res.json({ success: true });
  }
});
