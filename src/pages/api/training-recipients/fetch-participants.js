/**
 * ============================================
 * GET /api/training-recipients/fetch-participants
 * ============================================
 *
 * Fetches participants for a training recipient with org scoping.
 * Verifies training recipient belongs to user's organization.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id, optional } from '../../../lib/api/accepts.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { ownsRecord, readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { withOwnLinks } from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  accepts: {
    GET: {
      query: {
        trainingRecipientId: id('The training recipient\'s number'),
        projectId: optional(id('The project\'s number'))
      }
    }
  },
  GET: async (req, res) => {

  const { orgContext } = req;
  const { projectId, trainingRecipientId: trId } = req.query;

  // Verify training recipient belongs to org
  const trainingRecipient = await req.db.training_recipients.findUnique({
    where: { id: trId }
  });

  if (!trainingRecipient) {
    throw new NotFoundError('Training recipient not found');
  }

  // Fetch all participants belonging to this training recipient. Not through req.db: who is listed by name only, see
  // below, stays in the list
  const participants = await prisma.participants.findMany({
    where: {
      trainingRecipientId: trId
    },
    include: {
      role: true,
      training_recipient: {
        select: {
          id: true,
          name: true,
          sub_organizationId: true
        }
      }
    }
  });

  // A person whose own record belongs to another organization is listed by name and email
  // only: their department, role and training recipient are that organization's.
  const subOrganizationIds = readSubOrganizationIds(orgContext) || [];
  const describe = (participant, { isEnrolled, fromOtherTR }) => {
    const own = ownsRecord(participant.sub_organization, subOrganizationIds);
    const { role, training_recipient: recipient } = withOwnLinks(participant, subOrganizationIds);
    return {
      id: participant.id,
      firstName: participant.firstName,
      middleName: own ? participant.middleName : null,
      lastName: participant.lastName,
      email: participant.email,
      status: participant.participantStatus || 'Active',
      department: own ? participant.derpartement : null,
      role: (own && role?.title) || 'Participant',
      roleId: own ? role?.id ?? null : null,
      isEnrolled,
      fromOtherTR,
      trainingRecipientName: own ? recipient?.name : null
    };
  };

  // If projectId is provided, include enrollment information
  let formattedParticipants = [];
  let enrolledIds = [];

  if (projectId) {
    // Get ALL participants (including removed) to determine enrollment status
    // The project, when one is named, must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    const allProjectParticipants = await req.db.project_participants.findMany({
      where: {
        projectId: project.id
      },
      include: {
        participant: {
          include: {
            role: true,
            training_recipient: {
              select: {
                id: true,
                name: true,
                sub_organizationId: true
              }
            }
          }
        }
      }
    });

    // Only ACTIVE enrollments count as "enrolled"
    const activeEnrollments = allProjectParticipants.filter(p => p.status === 'active');

    // Separate by training recipient
    const fromThisTR = activeEnrollments.filter(p => p.participant.trainingRecipientId === trId);
    const fromOtherTRs = activeEnrollments.filter(p => p.participant.trainingRecipientId !== trId);

    enrolledIds = fromThisTR.map(p => p.participantId);

    // Participants from this training recipient
    const thisTrainingRecipientParticipants = participants.map(participant =>
      describe(participant, { isEnrolled: enrolledIds.includes(participant.id), fromOtherTR: false })
    );

    // Enrolled participants from other TRs (read-only, for display)
    const otherTRParticipants = fromOtherTRs.map(enrollment =>
      describe(enrollment.participant, { isEnrolled: true, fromOtherTR: true })
    );

    // Combine both lists
    formattedParticipants = [...thisTrainingRecipientParticipants, ...otherTRParticipants];
  } else {
    // No project context - just return all participants from this TR
    formattedParticipants = participants.map(participant => describe(participant, { isEnrolled: false, fromOtherTR: false }));
  }

  // Count enrolled and available
  const enrolledCount = formattedParticipants.filter(p => p.isEnrolled).length;
  const availableCount = formattedParticipants.length - enrolledCount;

  return res.status(200).json({
    success: true,
    participants: formattedParticipants,
    total: formattedParticipants.length,
    debug: {
      totalFromTR: participants.length,
      enrolled: enrolledCount,
      available: availableCount
    }
  });
  }
});
