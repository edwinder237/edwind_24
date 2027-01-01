import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { ownOrNull, ownsRecord, toRecordId } from '../../../lib/prisma/tenancy.js';
import prisma from '../../../lib/prisma';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { projectId, checklistItemId } = req.query;

    if (!projectId || !checklistItemId) {
      return res.status(400).json({ message: 'Project ID and Checklist Item ID are required' });
    }

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });
    const itemId = toRecordId(checklistItemId);

    try {
      // First, get the checklist item to find which course it belongs to.
      // Its course must be one of the caller's organization too.
      const checklistItem = itemId === null ? null : await prisma.course_checklist_items.findFirst({
        where: { id: itemId, course: { sub_organizationId: { in: req.orgContext.subOrganizationIds } } },
        select: { courseId: true }
      });

      if (!checklistItem) {
        return res.status(404).json({ message: 'Checklist item not found' });
      }

      // Get participants who are assigned to events for this specific course
      // Include both: participants in groups assigned to events AND participants directly assigned to events
      const participantsInCourseEvents = await prisma.project_participants.findMany({
        where: {
          projectId: project.id,
          status: { not: 'removed' }, // who left keeps the sessions that they attended, and isn't asked for the rest
          OR: [
            // Find participants who are in groups that are assigned to events with this courseId
            {
              group: {
                some: {
                  group: {
                    event_groups: {
                      some: {
                        event: {
                          courseId: checklistItem.courseId,
                          projectId: project.id
                        }
                      }
                    }
                  }
                }
              }
            },
            // Find participants directly assigned to events with this courseId
            {
              event_attendees: {
                some: {
                  event: {
                    courseId: checklistItem.courseId,
                    projectId: project.id
                  }
                }
              }
            }
          ]
        },
        include: {
          participant: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              sub_organization: true,
              trainingRecipientId: true,
              roleId: true,
              role: {
                select: {
                  id: true,
                  title: true,
                  sub_organizationId: true
                }
              }
            }
          }
        }
      });

      // Get progress records for this checklist item
      const progressRecords = await prisma.project_participants_course_checklist_progress.findMany({
        where: {
          projectId: project.id,
          checklistItemId: itemId
        }
      });

      // Create progress lookup map
      const progressMap = new Map(
        progressRecords.map(progress => [progress.participantId, progress])
      );

      // Transform participant data with progress information
      const participantProgress = participantsInCourseEvents.map(participant => {
        const progress = progressMap.get(participant.id);
        const { participant: userData } = participant;
        // A visitor's role and training recipient are their own organization's
        const own = ownsRecord(userData.sub_organization, req.orgContext.subOrganizationIds);

        return {
          participantId: participant.id,
          trainingRecipientId: own ? userData.trainingRecipientId : null,
          name: `${userData.firstName} ${userData.lastName}`,
          email: userData.email,
          role: (own && ownOrNull(userData.role, req.orgContext.subOrganizationIds)?.title) || 'Participant',
          status: participant.status,
          isActive: participant.status === 'active',
          completed: progress?.completed || false,
          completedAt: progress?.completedAt || null,
          notes: progress?.notes || null
        };
      });

      // Calculate summary statistics (completion rate based on active participants only)
      const activeParticipants = participantProgress.filter(p => p.isActive);
      const removedParticipants = participantProgress.filter(p => !p.isActive);
      const activeCompleted = activeParticipants.filter(p => p.completed);

      const summary = {
        total: participantProgress.length,
        active: activeParticipants.length,
        removed: removedParticipants.length,
        completed: activeCompleted.length,
        pending: activeParticipants.length - activeCompleted.length,
        completionRate: activeParticipants.length > 0
          ? Math.round((activeCompleted.length / activeParticipants.length) * 100)
          : 0
      };

      return res.status(200).json({
        summary,
        participants: participantProgress
      });
    } catch (error) {
      logFailure('Error fetching participant checklist progress:', error, req);
      return res.status(500).json({
        message: 'Error fetching participant progress'
      });
    }
  }
});
