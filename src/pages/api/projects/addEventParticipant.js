/**
 * ============================================
 * POST /api/projects/addEventParticipant
 * ============================================
 *
 * Adds a participant to an event. The event must belong to the signed-in
 * organization, and the participant must be enrolled in the event's project.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { id, oneOf, optional } from '../../../lib/api/accepts.js';
import { ATTENDANCE_STATUSES, ATTENDANCE_TYPES, addParticipantToEvent } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        eventId: id('The event\'s number'),
        participantId: id('The participant\'s number'),
        attendance_status: optional(oneOf('The attendance', ATTENDANCE_STATUSES)),
        attendanceType: optional(oneOf('The way the person was added', ATTENDANCE_TYPES))
      }
    }
  },
  POST: async (req, res) => {
    const { eventId, participantId, attendance_status, attendanceType } = req.body;

    const outcome = await addParticipantToEvent({
      db: prisma,
      orgContext: req.orgContext,
      eventId,
      participantId,
      attendanceStatus: attendance_status,
      attendanceType
    });

    if (outcome.error) {
      throw outcome.error.status === 404 ? new NotFoundError(outcome.error.message) : new ValidationError(outcome.error.message);
    }

    return res.status(201).json({
      message: 'Participant added to event successfully',
      attendee: outcome.attendee
    });
  }
});
