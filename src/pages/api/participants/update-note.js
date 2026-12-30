import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError } from '../../../lib/errors/index.js';
import { readNumericId, requireEnrolment } from '../../../lib/participants/toolAccessScope';

const MAX_NOTE_LENGTH = 2000;

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const enrolmentId = readNumericId(req.body?.projectParticipantId, 'project participant ID');
    const note = req.body?.note;

    if (note !== undefined && note !== null && note !== '' && (typeof note !== 'string' || note.length > MAX_NOTE_LENGTH)) {
      throw new ValidationError(`Note must be text of at most ${MAX_NOTE_LENGTH} characters`);
    }

    // The enrolment must be in one of the organisation's own projects
    await requireEnrolment(prisma, req.orgContext.subOrganizationIds, enrolmentId);

    const updated = await prisma.project_participants.update({
      where: { id: enrolmentId },
      data: { note: note || null },
      select: { id: true, note: true }
    });

    return res.status(200).json({
      success: true,
      message: 'Note updated successfully',
      data: updated
    });
  }
});
