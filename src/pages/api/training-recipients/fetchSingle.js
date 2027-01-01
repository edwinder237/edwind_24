/**
 * ============================================
 * GET /api/training-recipients/fetchSingle
 * ============================================
 *
 * Fetches a single training recipient with org scoping verification.
 * Verifies recipient belongs to user's organization before returning.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { ACTIVE_PROJECT_STATUS, projectStatusOf } from '../../../constants/index.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { id: id('The training recipient\'s number') } } },
  GET: async (req, res) => {

  const { orgContext } = req;
  const recipientId = req.query.id;

  // Fetch the training recipient with org scoping
  const recipient = await scopedFindUnique(orgContext, 'training_recipients', {
    where: { id: recipientId }
  });

  if (!recipient) {
    throw new NotFoundError('Training recipient not found');
  }

  // Fetch projects linked to this training recipient (scoped by org)
  const projects = await prisma.projects.findMany({
    where: {
      trainingRecipientId: recipientId,
      sub_organizationId: {
        in: orgContext.subOrganizationIds
      }
    },
    select: {
      id: true,
      title: true,
      summary: true,
      projectStatus: true,
      startDate: true,
      endDate: true,
      _count: { select: { participants: true, groups: true, events: true } }
    }
  });

  // Fetch all enrollments for this training recipient
  const enrollments = await prisma.project_participants.findMany({
    where: {
      trainingRecipientId: recipientId
    },
    include: {
      participant: {
        include: {
          role: true,
          training_recipient: true
        }
      },
      project: {
        select: {
          id: true,
          title: true,
          projectStatus: true
        }
      }
    }
  });

  // Aggregate participant data from all enrollments
  const allParticipants = [];
  const participantMap = new Map();

  // Process all enrollments
  enrollments.forEach(enrollment => {
    const participant = enrollment.participant;
    if (participant) {
      const key = participant.id;
      if (!participantMap.has(key)) {
        participantMap.set(key, {
          ...participant,
          projects: [],
          projectIds: new Set()
        });
      }
      const participantData = participantMap.get(key);

      if (!participantData.projectIds.has(enrollment.project.id)) {
        participantData.projectIds.add(enrollment.project.id);
        participantData.projects.push({
          id: enrollment.project.id,
          title: enrollment.project.title,
          status: projectStatusOf(enrollment.project.projectStatus),
          enrollmentStatus: enrollment.status || 'active',
          role: participant.role?.title || 'Participant'
        });
      }
    }
  });

  // Convert map to array and clean up internal tracking fields
  participantMap.forEach(participant => {
    const { projectIds, ...cleanParticipant } = participant;
    allParticipants.push(cleanParticipant);
  });

  // Calculate statistics
  const stats = {
    totalProjects: projects?.length || 0,
    activeProjects: projects.filter((project) => ACTIVE_PROJECT_STATUS.includes(projectStatusOf(project.projectStatus))).length,
    totalParticipants: allParticipants.length,
    totalEvents: projects.reduce((sum, project) => sum + project._count.events, 0)
  };

  // Parse location JSON if it exists
  let parsedRecipient = { ...recipient };
  if (recipient.location) {
    try {
      parsedRecipient.location = typeof recipient.location === 'string'
        ? JSON.parse(recipient.location)
        : recipient.location;
    } catch (error) {
      logFailure('Error parsing location JSON:', error, req);
      parsedRecipient.location = null;
    }
  }

  // Prepare response data
  const responseData = {
    recipient: {
      ...parsedRecipient,
      stats
    },
    participants: allParticipants,
    projects: projects.map(project => ({
      id: project.id,
      title: project.title,
      status: projectStatusOf(project.projectStatus),
      startDate: project.startDate,
      endDate: project.endDate,
      description: project.summary,
      participantCount: project._count.participants,
      groupCount: project._count.groups,
      eventCount: project._count.events
    }))
  };

  return res.status(200).json(responseData);
  }
});
