/**
 * ============================================
 * POST /api/participants/bulk-assign-role
 * ============================================
 *
 * Assigns a role to multiple participants at once.
 *
 * Body:
 * - participantIds (required): Array of participant IDs to update
 * - roleId (required): Role ID to assign (null to remove role)
 *
 * Response:
 * {
 *   success: true,
 *   updatedCount: number,
 *   participants: [...] // Updated participants
 * }
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id, key, listOf, orNone } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import {
  MAX_PARTICIPANTS_PER_REQUEST,
  requireParticipantRole,
} from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        participantIds: listOf('The list of participants', key('a participant'), { max: MAX_PARTICIPANTS_PER_REQUEST, filled: true }),
        roleId: orNone(id('The role\'s number'))
      }
    }
  },
  POST: async (req, res) => {
    const { orgContext } = req;
    const { roleId } = req.body;
    const participantIds = [...new Set(req.body.participantIds)];

    // All or nothing: every participant must be the organisation's own
    const existingParticipants = await req.db.participants.findMany({
      where: { id: { in: participantIds } },
      select: { id: true, sub_organization: true, roleId: true }
    });

    if (existingParticipants.length !== participantIds.length) {
      throw new NotFoundError('Participants not found or not accessible');
    }

    // The role must be one of each participant's own sub-organisation, and
    // active unless every participant of that sub-organisation already has
    // it. Checked once per sub-organisation.
    if (roleId !== null) {
      const bySubOrganization = new Map();
      for (const participant of existingParticipants) {
        const group = bySubOrganization.get(participant.sub_organization) || [];
        group.push(participant);
        bySubOrganization.set(participant.sub_organization, group);
      }
      for (const [subOrganization, group] of bySubOrganization) {
        const allHaveIt = group.every((participant) => participant.roleId === roleId);
        await requireParticipantRole(req.db, subOrganization, roleId, allHaveIt ? roleId : null);
      }
    }

    // Update all participants together: all or nothing
    const updated = await req.db.$transaction(async (db) => {
      const { count } = await db.participants.updateMany({
        where: { id: { in: participantIds } },
        data: { roleId, lastUpdated: new Date(), updatedby: orgContext.userId }
      });
      if (count !== participantIds.length) throw new NotFoundError('Participants not found or not accessible');
      return db.participants.findMany({
        where: { id: { in: participantIds } },
        include: { role: { select: { id: true, title: true, description: true } } }
      });
    });
    const byId = new Map(updated.map((participant) => [participant.id, participant]));
    const updatedParticipants = participantIds.map((participantId) => byId.get(participantId));

    return res.status(200).json({
      success: true,
      updatedCount: updatedParticipants.length,
      participants: updatedParticipants
    });
  }
});
