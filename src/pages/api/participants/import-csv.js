/**
 * ============================================
 * POST /api/participants/import-csv
 * ============================================
 *
 * Imports participants from CSV data into a project.
 * FIXED: Previously accepted any projectId without validation.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { anyRecord, id, listOf, readFields } from '../../../lib/api/accepts.js';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { countNewPlaces } from '../../../lib/participants/newPlaces.js';
import { PEOPLE_PER_REQUEST } from '../../../lib/participants/peoplePerRequest.js';
import { IMPORTED_PERSON, saidOtherwise, takenText } from '../../../lib/participants/personFields.js';
import { findOwnProject } from '../../../lib/projects/ownProject.js';
import { enrol } from '../../../lib/projects/projectMembers';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

// What the import window sends for a row whose role column is empty
const NO_ROLE_GIVEN = 'participant';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectId: id('The project\'s number'),
        // Each row is read by itself below: what is wrong with one is said of that one, and the others are imported
        participants: listOf('The list of people', anyRecord('a row'), { max: PEOPLE_PER_REQUEST, filled: true })
      }
    }
  },
  POST: async (req, res) => {
    const { orgContext } = req;
    const { participants, projectId } = req.body;

    const project = await findOwnProject({ db: prisma, orgContext, projectId, select: { id: true, trainingRecipientId: true, sub_organizationId: true } });
    if (!project) throw new NotFoundError('Project not found');
    if (!project.trainingRecipientId) {
      throw new ValidationError('Project has no training recipient. Cannot import participants: project must be linked to a training recipient');
    }

    const rows = participants.map((sent) => {
      const { values, says } = readFields(IMPORTED_PERSON, sent);
      return { sent, says, person: values && { ...values, email: values.email.toLowerCase() } };
    });

    // Before anything is saved: either there is a place for all of these people, or none of them is imported
    const addresses = [...new Set(rows.filter(({ person }) => person).map(({ person }) => person.email))];
    const newPlaces = await countNewPlaces(prisma, addresses.length, { email: { in: addresses }, sub_organization: project.sub_organizationId });
    if (newPlaces > 0) {
      const limitCheck = await enforceResourceLimit(orgContext.organizationId, RESOURCES.PARTICIPANTS, newPlaces);
      if (!limitCheck.allowed) {
        const left = Math.max(0, limitCheck.body.available);
        return res.status(limitCheck.status).json({
          ...limitCheck.body,
          message: `Your plan has room for ${left} more ${left === 1 ? 'person' : 'people'}, and this list needs ${newPlaces}. ${participants.length === 1 ? 'This person was not imported.' : `None of these ${participants.length} were imported.`}`
        });
      }
    }

    const createdParticipants = [];
    const errors = [];
    const withoutRole = [];
    const alreadyHere = [];

    const roles = await prisma.sub_organization_participant_role.findMany({
      where: { isActive: true, sub_organizationId: project.sub_organizationId },
      select: { id: true, title: true }
    });
    /** A role by its number, otherwise by its title */
    const roleFor = (given) => {
      const title = given.toLowerCase().trim();
      return (roles.find(({ id }) => id === Number(given)) ?? roles.find((role) => role.title.toLowerCase() === title))?.id ?? null;
    };

    // Each person is saved, or refused, alone: a row that the database refuses undoes only itself
    for (const { sent, says, person } of rows) {
      if (says) {
        errors.push({ email: sent.email, error: `${says}.` });
        continue;
      }
      try {
        const { participant, isNew, roleNotFound, notTaken } = await prisma.$transaction(async (tx) => {
          // Check if participant with this email already exists IN THIS SUB-ORGANIZATION
          const existingParticipant = await tx.participants.findFirst({
            where: { email: person.email, sub_organization: project.sub_organizationId }
          });

          const { toolAccess, roleId: givenRole, ...details } = person;
          let participant = existingParticipant;
          const isRoleGiven = Boolean(givenRole) && givenRole !== NO_ROLE_GIVEN;
          let roleNotFound = false;
          let notTaken = [];

          if (existingParticipant) {
            // Use existing participant, but update tag if provided
            if (person.tag) await tx.participants.update({ where: { id: participant.id }, data: { tag: person.tag } });
            notTaken = saidOtherwise(person, existingParticipant);
            if (isRoleGiven && roleFor(givenRole) !== existingParticipant.roleId) notTaken.push('role');
          } else {
            const roleId = givenRole ? roleFor(givenRole) : null;
            roleNotFound = !roleId && isRoleGiven;

            // Create new participant
            participant = await tx.participants.create({
              data: {
                ...details,
                tag: person.tag ?? null,
                roleId,
                participantType: person.participantType ?? 'student',
                participantStatus: person.participantStatus ?? 'active',
                profilePrefs: {},
                credentials: {},
                trainingRecipientId: project.trainingRecipientId,
                sub_organization: project.sub_organizationId, // Use project's sub-organization
                createdBy: 'csv-import',
                updatedby: 'csv-import',
              }
            });
          }

          // Their tool login. When it can't be saved, the person isn't either, and the answer says so
          if (toolAccess?.tool && toolAccess.username && toolAccess.accessCode) {
            // Check if tool access already exists for this participant and tool
            const existingToolAccess = await tx.toolAccesses.findFirst({
              where: {
                participantId: participant.id,
                tool: toolAccess.tool,
                username: toolAccess.username
              }
            });

            if (!existingToolAccess) {
              await tx.toolAccesses.create({
                data: {
                  tool: toolAccess.tool,
                  toolType: toolAccess.toolType || toolAccess.tool.toLowerCase(),
                  toolUrl: toolAccess.toolUrl || null,
                  toolDescription: toolAccess.toolDescription || null,
                  username: toolAccess.username,
                  accessCode: toolAccess.accessCode,
                  participantId: participant.id,
                  isActive: true,
                  createdBy: 'csv-import',
                  updatedBy: 'csv-import'
                }
              });
            }
          }

          await enrol(tx, project, participant.id);
          return { participant, isNew: !existingParticipant, roleNotFound, notTaken };
        }, {
          timeout: 30000, // 30 second timeout per person
        });

        createdParticipants.push({
          id: participant.id,
          email: participant.email,
          firstName: participant.firstName,
          lastName: participant.lastName,
          status: isNew ? 'created' : 'existing'
        });
        if (roleNotFound) {
          withoutRole.push({
            email: sent.email,
            error: `Imported without a role: this project has no role "${person.roleId}".`
          });
        }
        if (notTaken.length > 0) {
          alreadyHere.push({
            email: sent.email,
            error: `Was here already, and stays as they are. Not taken from the file: ${notTaken.join(', ')}.`
          });
        }
      } catch (error) {
        logFailure('Error processing participant:', error, req);
        errors.push({
          email: sent.email,
          error: takenText(error) ?? 'This person could not be imported. Check the row and try again.'
        });
      }
    }

    const result = { createdParticipants, errors };

    return res.status(200).json({
      success: true,
      message: `Successfully processed ${result.createdParticipants.length} participants`,
      data: {
        imported: result.createdParticipants,
        errors: result.errors,
        withoutRole,
        alreadyHere, // who keeps what the file says otherwise
        summary: {
          total: participants.length,
          successful: result.createdParticipants.length,
          failed: result.errors.length,
          newParticipants: result.createdParticipants.filter(p => p.status === 'created').length,
          existingParticipants: result.createdParticipants.filter(p => p.status === 'existing').length
        }
      }
    });
  }
});
