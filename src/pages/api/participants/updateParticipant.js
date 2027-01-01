/**
 * ============================================
 * POST/PUT /api/participants/updateParticipant
 * ============================================
 *
 * Updates a participant's information.
 * FIXED: Previously updated any participant without org validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { formOf, key } from '../../../lib/api/accepts.js';
import { scopedFindUnique, scopedUpdate } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import prisma from '../../../lib/prisma';
import { CHANGED_PERSON, refuseTooLong, takenText } from '../../../lib/participants/personFields.js';
import { requireParticipantRole, withOwnLinks } from '../../../lib/participants/toolAccessScope';
import { logFailure } from '../../../lib/errors/errorLog.js';

const FIELDS = { body: { participantId: key('The participant'), updates: formOf('The change', CHANGED_PERSON) } };

async function updateHandler(req, res) {
  const { orgContext } = req;
  const { participantId, updates: { role, ...texts } } = req.body;

  // The participant must be the organisation's own, before anything else
  const saved = await scopedFindUnique(orgContext, 'participants', { where: { id: participantId } });
  if (!saved) throw new NotFoundError('Participant not found');
  refuseTooLong(texts, saved);

  try {
    const changes = { ...texts, updatedby: orgContext.userId, lastUpdated: new Date() };
    // People are looked up by their address in small letters, when they are added again or imported
    if (texts.email && texts.email !== saved.email) changes.email = texts.email.toLowerCase();
    if (role === null) changes.role = { disconnect: true };
    if (role) {
      // The role must be one of the participant's own sub-organisation, and
      // active unless it is the one already set
      await requireParticipantRole(prisma, saved.sub_organization, role, saved.roleId ?? null);
      changes.role = { connect: { id: role } };
    }

    // Update the participant with org scoping
    const updatedParticipant = await scopedUpdate(orgContext, 'participants', {
      where: { id: participantId },
      data: changes,
      include: {
        role: {
          select: {
            id: true,
            title: true,
            description: true,
            sub_organizationId: true
          }
        },
        training_recipient: true,
        toolAccesses: {
          where: {
            isActive: true
          },
          orderBy: {
            tool: 'asc'
          }
        }
      }
    });

    return res.status(200).json({
      message: "Participant updated successfully",
      participant: withOwnLinks(updatedParticipant, orgContext.subOrganizationIds)
    });
  } catch (error) {
    logFailure('Error updating participant:', error, req);

    if (error.code === 'P2025') {
      throw new NotFoundError('Participant not found');
    }

    const taken = takenText(error);
    if (taken) throw new ValidationError(taken);

    throw error;
  }
}

export default createHandler({
  scope: 'org',
  accepts: { POST: FIELDS, PUT: FIELDS },
  POST: updateHandler,
  PUT: updateHandler
});
