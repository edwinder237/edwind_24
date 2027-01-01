import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id, optional, text } from '../../../lib/api/accepts.js';
import { requireEnrolment } from '../../../lib/participants/toolAccessScope';

const MAX_NOTE_LENGTH = 2000;

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectParticipantId: id('The participant\'s number'),
        note: optional(text('The note', { max: MAX_NOTE_LENGTH }))
      }
    }
  },
  POST: async (req, res) => {
    const { projectParticipantId: enrolmentId, note } = req.body;

    // The enrolment must be in one of the organisation's own projects
    await requireEnrolment(prisma, req.orgContext.subOrganizationIds, enrolmentId);

    const updated = await prisma.project_participants.update({
      where: { id: enrolmentId },
      data: { note },
      select: { id: true, note: true }
    });

    return res.status(200).json({
      success: true,
      message: 'Note updated successfully',
      data: updated
    });
  }
});
