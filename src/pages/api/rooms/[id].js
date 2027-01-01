import { createHandler } from '../../../lib/api/createHandler';
import { STAYS, id, optional } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { ROOM, WITH_RECIPIENT, roomToSave } from '../../../lib/rooms/roomFields.js';

const query = { id: id('The room\'s number') };

/** The room is one of the organization's (req.db), or it isn't found */
async function requireRoom(req) {
  const room = await req.db.rooms.findFirst({ where: { id: req.query.id }, include: WITH_RECIPIENT });
  if (!room) throw new NotFoundError('Room not found');
  return room;
}

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query },
    PUT: { query, body: { ...ROOM, trainingRecipientId: optional(id('The training recipient\'s number'), { empty: STAYS }) } },
    DELETE: { query },
  },
  GET: async (req, res) => res.json(await requireRoom(req)),
  PUT: async (req, res) => {
    const { id: roomId } = await requireRoom(req);
    const updated = await req.db.rooms.update({
      where: { id: roomId },
      data: { ...roomToSave(req.body), updatedBy: req.orgContext.userId },
      include: WITH_RECIPIENT
    });
    return res.json(updated);
  },
  DELETE: async (req, res) => {
    const { id: roomId } = await requireRoom(req);
    await req.db.rooms.update({ where: { id: roomId }, data: { isActive: false, updatedBy: req.orgContext.userId } });
    return res.json({ success: true });
  }
});
