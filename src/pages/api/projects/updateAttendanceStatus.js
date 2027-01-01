import { createHandler } from '../../../lib/api/createHandler';
import { id, oneOf } from '../../../lib/api/accepts.js';
import { requireEvent } from '../../../lib/api/orgGuards.js';
import { ATTENDANCE_STATUSES } from '../../../lib/projects/projectMembers.js';
import prisma from "../../../lib/prisma";

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        eventId: id('The event\'s number'),
        participantId: id('The participant\'s number'),
        attendance_status: oneOf('The attendance', ATTENDANCE_STATUSES)
      }
    }
  },
  POST: async (req, res) => {
    const { eventId, participantId, attendance_status } = req.body;

    // The event must belong to a project of the caller's organization
    const event = await requireEvent(req, eventId, { select: { id: true } });

    const updatedAttendee = await prisma.event_attendees.updateMany({
      where: {
        eventsId: event.id,
        enrolleeId: participantId
      },
      data: {
        attendance_status: attendance_status,
        updatedby: req.orgContext.userId
      }
    });

    if (updatedAttendee.count === 0) {
      return res.status(404).json({ error: 'Attendee not found for this event' });
    }

    return res.status(200).json({
      message: 'Attendance status updated successfully',
      count: updatedAttendee.count
    });
  }
});
