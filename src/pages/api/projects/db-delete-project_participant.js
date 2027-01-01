import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { takeOutOfProject } from '../../../lib/projects/projectMembers';

export default createHandler({
  POST: async (req, res) => {
    const { participantId } = req.body;

    const enrolleeId = requireId(participantId, 'The participant\'s number');

    // Verify the project_participant exists and belongs to a project in the user's org
    const projectParticipant = await prisma.project_participants.findUnique({
      where: { id: enrolleeId },
      include: { project: { select: { sub_organizationId: true } } }
    });

    if (!projectParticipant || !req.orgContext.subOrganizationIds.includes(projectParticipant.project.sub_organizationId)) {
      throw new NotFoundError('Participant not found');
    }

    const ended = await takeOutOfProject(prisma, [enrolleeId]);
    const { project, ...enrolment } = projectParticipant;

    res.status(200).json({
      message: 'Participant successfully marked as removed',
      participant: { ...enrolment, status: 'removed' },
      groupMembershipsRemoved: ended.groups,
      eventAttendeesRemoved: ended.sessions
    });
  }
});
