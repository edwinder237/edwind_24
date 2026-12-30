import { createHandler } from '../../../lib/api/createHandler';
import prisma from "../../../lib/prisma";
import { readNumericId, readEnrolmentIds, requireEnrolments } from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    // Whole-number ids, without repeats, a limited number at a time
    const ids = readEnrolmentIds(req.body?.participantIds);
    const projectId = req.body?.projectId ? readNumericId(req.body.projectId, 'project') : null;

    // All or nothing: every enrolment must be in one of the organisation's own projects
    await requireEnrolments(prisma, req.orgContext.subOrganizationIds, ids, projectId);

    // Mark them removed (soft delete) and take them off events, together
    const [updatedProjectParticipants, deletedAttendees] = await prisma.$transaction([
      prisma.project_participants.updateMany({
        where: { id: { in: ids } },
        data: { status: 'removed' }
      }),
      prisma.event_attendees.deleteMany({
        where: { enrolleeId: { in: ids } }
      })
    ]);

    res.status(200).json({
      message: `${updatedProjectParticipants.count} participants successfully marked as removed`,
      count: updatedProjectParticipants.count,
      eventAttendeesRemoved: deletedAttendees.count
    });
  }
});
