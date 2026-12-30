import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { readNumericId, requireEnrolment } from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const enrolmentId = readNumericId(req.query.projectParticipantId, 'project participant ID');

    // The enrolment must be in one of the organisation's own projects
    await requireEnrolment(prisma, req.orgContext.subOrganizationIds, enrolmentId);

    const participant = await prisma.project_participants.findUnique({
      where: { id: enrolmentId },
      select: { note: true }
    });

    return res.status(200).json({ note: participant?.note ?? null });
  }
});
