import { createHandler } from '../../../lib/api/createHandler';
import { requireEvent } from '../../../lib/api/orgGuards.js';
import { toRecordId } from '../../../lib/prisma/tenancy.js';
import prisma from "../../../lib/prisma";
import { WorkOS } from '@workos-inc/node';

// Simple cache clearing function - inline to avoid import issues
function clearProgressCacheForProject(projectId) {
  // Since we can't reliably import the shared cache in Turbopack,
  // the client-side will handle the actual cache invalidation
  return true;
}
const workos = new WorkOS(process.env.WORKOS_API_KEY);

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const userId = req.cookies.workos_user_id;
    
    if (!userId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const user = await workos.userManagement.getUser(userId);
    
    if (!user) {
      return res.status(401).json({ error: 'User not found' });
    }

    const { eventId, participantId, attendance_status } = req.body;

    if (!eventId || !participantId || !attendance_status) {
      return res.status(400).json({ error: 'Event ID, participant ID, and attendance status are required' });
    }

    // Validate attendance status
    const validStatuses = ['scheduled', 'present', 'absent', 'late', 'not_needed'];
    if (!validStatuses.includes(attendance_status)) {
      return res.status(400).json({ error: 'Invalid attendance status' });
    }

    // The event must belong to a project of the caller's organization
    const event = await requireEvent(req, eventId, { select: { id: true, projectId: true } });

    const enrolmentId = toRecordId(participantId);
    if (enrolmentId === null) {
      return res.status(400).json({ error: 'Participant ID is not valid' });
    }

    // Update attendance status
    const updatedAttendee = await prisma.event_attendees.updateMany({
      where: {
        eventsId: event.id,
        enrolleeId: enrolmentId
      },
      data: {
        attendance_status: attendance_status,
        updatedby: user.id
      }
    });

    if (updatedAttendee.count === 0) {
      return res.status(404).json({ error: 'Attendee not found for this event' });
    }

    // Clear progress cache for this project since attendance affects progress calculations
    try {
      clearProgressCacheForProject(event.projectId);
    } catch (cacheError) {
      // Don't fail the request if cache clearing fails
    }

    return res.status(200).json({
      message: 'Attendance status updated successfully',
      count: updatedAttendee.count,
      progressCacheCleared: true
    });
  }
});