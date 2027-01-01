import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { ROOM, WITH_RECIPIENT, roomToSave } from '../../../lib/rooms/roomFields.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { ...ROOM, trainingRecipientId: id('The training recipient\'s number') } } },
  GET: async (req, res) => {
    const rooms = await req.db.rooms.findMany({ where: { isActive: true }, include: WITH_RECIPIENT, orderBy: { name: 'asc' } });
    return res.json(rooms);
  },
  POST: async (req, res) => {
    const room = await req.db.rooms.create({
      data: { ...roomToSave(req.body), createdBy: req.orgContext.userId },
      include: WITH_RECIPIENT
    });
    return res.status(201).json(room);
  }
});
