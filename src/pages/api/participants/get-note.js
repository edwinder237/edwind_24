import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

/** The note on somebody's enrolment in one of the organization's own projects */
export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { projectParticipantId: id('The participant\'s number') } } },
  GET: async (req, res) => {
    const enrolment = await req.db.project_participants.findFirst({ where: { id: req.query.projectParticipantId }, select: { note: true } });
    if (!enrolment) throw new NotFoundError('Participant not found');
    return res.status(200).json({ note: enrolment.note });
  }
});
