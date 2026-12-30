/**
 * ============================================
 * POST/PUT /api/participants/updateParticipant
 * ============================================
 *
 * Updates a participant's information.
 * FIXED: Previously updated any participant without org validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique, scopedUpdate } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import prisma from '../../../lib/prisma';
import { toId } from '../../../lib/calendar/eventLinks.js';
import { readParticipantId, requireParticipant, requireParticipantRole } from '../../../lib/participants/toolAccessScope';

async function updateHandler(req, res) {
  const { orgContext } = req;
  const { updates } = req.body || {};
  const participantId = readParticipantId(req.body?.participantId);

  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    throw new ValidationError('Updates object is required');
  }

  // The participant must be the organisation's own, before anything else
  await requireParticipant(prisma, orgContext.subOrganizationIds, participantId);

  try {
    // Verify participant ownership
    const existingParticipant = await scopedFindUnique(orgContext, 'participants', {
      where: { id: participantId }
    });

    if (!existingParticipant) {
      throw new NotFoundError('Participant not found');
    }

    // Extract valid fields for updating
    const validFields = {};

    if (updates.firstName !== undefined) validFields.firstName = updates.firstName;
    if (updates.lastName !== undefined) validFields.lastName = updates.lastName;
    if (updates.email !== undefined) validFields.email = updates.email;
    if (updates.derpartement !== undefined) validFields.derpartement = updates.derpartement;
    if (updates.tag !== undefined) validFields.tag = updates.tag;
    if (updates.notes !== undefined) validFields.notes = updates.notes;
    if (updates.participantStatus !== undefined) validFields.participantStatus = updates.participantStatus;
    if (updates.participantType !== undefined) validFields.participantType = updates.participantType;
    if (updates.externalId !== undefined) validFields.externalId = updates.externalId || null;

    // Handle role relationship
    if (updates.role !== undefined) {
      if (updates.role === null) {
        // Disconnect role if null
        validFields.role = { disconnect: true };
      } else if (updates.role.id !== undefined && updates.role.id !== null && updates.role.id !== '') {
        // Connect to one of the organisation's own roles
        const roleId = toId(updates.role.id);
        if (roleId === null) {
          throw new ValidationError('Invalid role');
        }
        await requireParticipantRole(prisma, orgContext.subOrganizationIds, roleId);
        validFields.role = { connect: { id: roleId } };
      }
    }

    // Add updatedBy and lastUpdated
    validFields.updatedby = orgContext.userId;
    validFields.lastUpdated = new Date();

    // Update the participant with org scoping
    const updatedParticipant = await scopedUpdate(orgContext, 'participants', {
      where: { id: participantId },
      data: validFields,
      include: {
        role: {
          select: {
            id: true,
            title: true,
            description: true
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
      participant: updatedParticipant
    });
  } catch (error) {
    console.error('Error updating participant:', error);

    if (error.code === 'P2025') {
      throw new NotFoundError('Participant not found');
    }

    if (error.code === 'P2002') {
      throw new ValidationError('Email already exists. Please use a different email address.');
    }

    throw error;
  }
}

export default createHandler({
  scope: 'org',
  POST: updateHandler,
  PUT: updateHandler
});
