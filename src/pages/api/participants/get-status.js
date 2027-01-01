import { createHandler } from '../../../lib/api/createHandler';
import { key } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

/** The status of one of the organization's own people, for the window about them: what it has can be older */
export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { participantId: key('The participant') } } },
  GET: async (req, res) => {
    const participant = await req.db.participants.findFirst({ where: { id: req.query.participantId }, select: { participantStatus: true } });
    if (!participant) throw new NotFoundError('Participant not found');
    return res.status(200).json({ participantStatus: participant.participantStatus });
  }
});
