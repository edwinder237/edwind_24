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
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { PEOPLE_PER_REQUEST } from '../../../lib/participants/peoplePerRequest.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

// What the import window sends for a row whose role column is empty
const NO_ROLE_GIVEN = 'participant';

const addressOf = (person) => person.email.toLowerCase().trim();

/**
 * How many of these people the plan doesn't count yet. It counts people who are in a project, each of them once: so
 * whoever is in one already, or twice in the file, takes no new place.
 */
async function countNewPlaces(people, subOrganizationId) {
  const addresses = new Set(people.filter((person) => typeof person?.email === 'string').map(addressOf));
  const counted = await prisma.participants.count({
    where: { email: { in: [...addresses] }, sub_organization: subOrganizationId, projects: { some: {} } }
  });
  return addresses.size - counted;
}

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
  const { orgContext } = req;
    const { participants, projectId } = req.body;

    if (!participants || !Array.isArray(participants) || participants.length === 0) {
      throw new ValidationError('Participants array is required');
    }

    if (participants.length > PEOPLE_PER_REQUEST) {
      throw new ValidationError(`At most ${PEOPLE_PER_REQUEST} people can be imported at once. Split the list and import the parts one by one.`);
    }

    if (!projectId) {
      throw new ValidationError('Project ID is required');
    }

    // Verify project ownership
    const project = await scopedFindUnique(orgContext, 'projects', {
      where: { id: parseInt(projectId) },
      select: {
        trainingRecipientId: true,
        sub_organizationId: true
      }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    if (!project.trainingRecipientId) {
      throw new ValidationError('Project has no training recipient. Cannot import participants: project must be linked to a training recipient');
    }

    // Before anything is saved: either there is a place for all of these people, or none of them is imported
    const newPlaces = await countNewPlaces(participants, project.sub_organizationId);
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

    const roles = await prisma.sub_organization_participant_role.findMany({
      where: { isActive: true, sub_organizationId: project.sub_organizationId },
      select: { id: true, title: true }
    });
    /** A role by its number, otherwise by its title */
    const roleFor = (given) => {
      const title = String(given).toLowerCase().trim();
      return (roles.find(({ id }) => id === Number(given)) ?? roles.find((role) => role.title.toLowerCase() === title))?.id ?? null;
    };

    // Each person is saved, or refused, alone: a row that the database refuses undoes only itself
    for (const participantData of participants) {
      try {
        const { participant, isNew, roleNotFound } = await prisma.$transaction(async (tx) => {
          // Check if participant with this email already exists IN THIS SUB-ORGANIZATION
          const existingParticipant = await tx.participants.findFirst({
            where: {
              email: addressOf(participantData),
              sub_organization: project.sub_organizationId
            }
          });

          let participant;
          let roleNotFound = false;
          
          if (existingParticipant) {
            // Use existing participant, but update tag if provided
            participant = existingParticipant;
            if (participantData.tag) {
              await tx.participants.update({
                where: { id: participant.id },
                data: { tag: participantData.tag }
              });
              participant.tag = participantData.tag;
            }
          } else {
            const roleId = participantData.roleId ? roleFor(participantData.roleId) : null;
            roleNotFound = !roleId && Boolean(participantData.roleId) && participantData.roleId !== NO_ROLE_GIVEN;

            // Create new participant
            participant = await tx.participants.create({
              data: {
                firstName: participantData.firstName,
                lastName: participantData.lastName,
                middleName: participantData.middleName || null,
                email: addressOf(participantData),
                derpartement: participantData.derpartement || null,
                tag: participantData.tag || null,
                roleId,
                participantType: participantData.participantType || 'student',
                participantStatus: participantData.participantStatus || 'active',
                notes: participantData.notes || null,
                externalId: participantData.externalId || null,
                profilePrefs: participantData.profilePrefs || {},
                credentials: participantData.credentials || {},
                trainingRecipientId: project.trainingRecipientId,
                sub_organization: project.sub_organizationId, // Use project's sub-organization
                createdBy: 'csv-import',
                updatedby: 'csv-import',
              }
            });
          }

          // Their tool login. When it can't be saved, the person isn't either, and the answer says so
          if (participantData.toolAccess && participantData.toolAccess.tool && participantData.toolAccess.username && participantData.toolAccess.accessCode) {
            // Check if tool access already exists for this participant and tool
            const existingToolAccess = await tx.toolAccesses.findFirst({
              where: {
                participantId: participant.id,
                tool: participantData.toolAccess.tool,
                username: participantData.toolAccess.username
              }
            });

            if (!existingToolAccess) {
              await tx.toolAccesses.create({
                data: {
                  tool: participantData.toolAccess.tool,
                  toolType: participantData.toolAccess.toolType || participantData.toolAccess.tool.toLowerCase(),
                  toolUrl: participantData.toolAccess.toolUrl || null,
                  toolDescription: participantData.toolAccess.toolDescription || null,
                  username: participantData.toolAccess.username,
                  accessCode: participantData.toolAccess.accessCode,
                  participantId: participant.id,
                  isActive: true,
                  createdBy: 'csv-import',
                  updatedBy: 'csv-import'
                }
              });
            }
          }

          // Check if participant is already enrolled in this project
          const existingEnrollment = await tx.project_participants.findFirst({
            where: {
              projectId: parseInt(projectId),
              participantId: participant.id
            }
          });

          if (!existingEnrollment) {
            // Add participant to project
            await tx.project_participants.create({
              data: {
                projectId: parseInt(projectId),
                participantId: participant.id,
                trainingRecipientId: project.trainingRecipientId, // Set TR on enrollment
                status: 'active'
              }
            });
          } else if (existingEnrollment.status !== 'active') {
            // Reactivate if previously removed
            await tx.project_participants.update({
              where: { id: existingEnrollment.id },
              data: {
                status: 'active',
                trainingRecipientId: project.trainingRecipientId // Update TR on reactivation
              }
            });
          }

          return { participant, isNew: !existingParticipant, roleNotFound };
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
            email: participantData.email,
            error: `Imported without a role: this project has no role "${participantData.roleId}".`
          });
        }
      } catch (error) {
        logFailure('Error processing participant:', error, req);
        errors.push({
          email: participantData.email,
          error: 'This person could not be imported. Check the row and try again.'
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