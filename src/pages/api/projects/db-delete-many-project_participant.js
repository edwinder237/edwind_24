import { createHandler } from '../../../lib/api/createHandler';
import { id, listOf, optional } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { MAX_ENROLMENTS_PER_REQUEST } from '../../../lib/participants/toolAccessScope';
import { takeOutOfProject } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        participantIds: listOf('The list of participants', id('a participant\'s number'), { max: MAX_ENROLMENTS_PER_REQUEST, filled: true }),
        projectId: optional(id('The project\'s number'))
      }
    }
  },
  POST: async (req, res) => {
    const { projectId } = req.body;
    const ids = [...new Set(req.body.participantIds)];

    // All or nothing: every enrolment must be in one of the organisation's own projects
    const found = await req.db.project_participants.count({ where: { id: { in: ids }, ...(projectId && { projectId }) } });
    if (found !== ids.length) throw new NotFoundError('Participant not found');

    const ended = await takeOutOfProject(req.db, ids);

    res.status(200).json({
      message: `${ended.people} participants successfully marked as removed`,
      count: ended.people,
      eventAttendeesRemoved: ended.sessions
    });
  }
});
