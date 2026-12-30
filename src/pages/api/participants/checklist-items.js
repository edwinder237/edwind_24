import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { readSubOrganizationIds, toRecordId } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    return await getParticipantChecklistItems(req, res);
  },
  PUT: async (req, res) => {
    return await updateParticipantChecklistProgress(req, res);
  }
});

// GET - Fetch participant-only checklist items for a specific participant
async function getParticipantChecklistItems(req, res) {
  const { participantId } = req.query;

  if (!participantId) {
    return res.status(400).json({ message: 'Participant ID is required' });
  }

  // Everything below is looked up through the caller's organization
  const subOrganizationIds = readSubOrganizationIds(req.orgContext);
  if (!subOrganizationIds) {
    return res.status(400).json({ message: 'Organization context is required' });
  }
  const ownProject = { sub_organizationId: { in: subOrganizationIds } };
  const ownCourse = { sub_organizationId: { in: subOrganizationIds } };

  try {
    // The person's enrolment in a project of the caller's organization
    const projectParticipant = await prisma.project_participants.findFirst({
      where: { participant: { id: String(participantId) }, project: ownProject },
      select: { id: true, projectId: true }
    });

    if (!projectParticipant) {
      return res.status(404).json({ message: 'Project participant not found' });
    }

    const [enrolledCourses, eventCourses] = await Promise.all([
      prisma.courses_enrollee_progress.findMany({
        where: { enrollee: { id: projectParticipant.id } },
        select: { courseId: true }
      }),
      prisma.events.findMany({
        where: {
          event_attendees: { some: { enrolleeId: projectParticipant.id } },
          project: ownProject,
          courseId: { not: null }
        },
        select: { courseId: true }
      })
    ]);

    const courseIds = [...new Set([
      ...enrolledCourses.map(ec => ec.courseId),
      ...eventCourses.map(ec => ec.courseId)
    ])];

    if (courseIds.length === 0) {
      return res.status(200).json([]);
    }

    const checklistItems = await prisma.course_checklist_items.findMany({
      where: {
        courseId: { in: courseIds },
        course: ownCourse,
        participantOnly: true
      },
      include: {
        course: { select: { id: true, title: true } },
        module: { select: { id: true, title: true } },
        participant_progress: {
          where: {
            participantId: projectParticipant.id,
            projectId: projectParticipant.projectId
          },
          select: { id: true, completed: true, completedAt: true, completedBy: true, notes: true }
        }
      },
      orderBy: [
        { course: { title: 'asc' } },
        { category: 'asc' },
        { itemOrder: 'asc' },
        { createdAt: 'asc' }
      ]
    });

    const groupedItems = checklistItems.reduce((acc, item) => {
      const courseTitle = item.course.title;
      if (!acc[courseTitle]) {
        acc[courseTitle] = {
          courseId: item.course.id,
          courseTitle,
          items: []
        };
      }
      
      const progress = item.participant_progress[0];
      acc[courseTitle].items.push({
        id: item.id,
        title: item.title,
        description: item.description,
        category: item.category,
        priority: item.priority,
        moduleId: item.moduleId,
        itemOrder: item.itemOrder,
        participantOnly: item.participantOnly,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        module: item.module,
        completed: progress?.completed || false,
        completedAt: progress?.completedAt,
        completedBy: progress?.completedBy,
        notes: progress?.notes,
        progressId: progress?.id
      });
      return acc;
    }, {});

    return res.status(200).json(Object.values(groupedItems));
  } catch (error) {
    console.error('Error fetching participant checklist items:', error);
    return res.status(500).json({ 
      message: 'Failed to fetch checklist items',
      error: error.message 
    });
  }
}

async function updateParticipantChecklistProgress(req, res) {
  const { participantId, checklistItemId, completed, notes } = req.body;

  if (!participantId || !checklistItemId || typeof completed !== 'boolean') {
    return res.status(400).json({ message: 'participantId, checklistItemId, and completed status are required' });
  }

  // Everything below is looked up through the caller's organization
  const subOrganizationIds = readSubOrganizationIds(req.orgContext);
  if (!subOrganizationIds) {
    return res.status(400).json({ message: 'Organization context is required' });
  }
  const ownProject = { sub_organizationId: { in: subOrganizationIds } };
  const ownCourse = { sub_organizationId: { in: subOrganizationIds } };

  try {
    // The enrolment must be in a project of the caller's organization.
    // A number is the enrolment's own id; anything else is the person's id.
    const enrolmentId = toRecordId(participantId);
    const projectParticipant = await prisma.project_participants.findFirst({
      where: enrolmentId !== null
        ? { id: enrolmentId, project: ownProject }
        : { participant: { id: String(participantId) }, project: ownProject },
      select: { id: true, projectId: true }
    });

    if (!projectParticipant) {
      return res.status(404).json({ message: 'Project participant not found' });
    }

    // The checklist item must belong to a course of the caller's organization
    const checklistItemRecordId = toRecordId(checklistItemId);
    const checklistItem = checklistItemRecordId === null ? null : await prisma.course_checklist_items.findFirst({
      where: { id: checklistItemRecordId, course: ownCourse },
      select: { id: true, participantOnly: true, courseId: true }
    });

    if (!checklistItem) {
      return res.status(404).json({ message: 'Checklist item not found' });
    }

    const progressRecord = await prisma.project_participants_course_checklist_progress.upsert({
      where: {
        unique_participant_checklist_item: {
          projectId: projectParticipant.projectId,
          participantId: projectParticipant.id,
          checklistItemId: checklistItem.id
        }
      },
      update: {
        completed,
        completedAt: completed ? new Date() : null,
        completedBy: completed ? String(participantId) : null,
        notes: notes || null,
        updatedBy: String(participantId)
      },
      create: {
        projectId: projectParticipant.projectId,
        participantId: projectParticipant.id,
        checklistItemId: checklistItem.id,
        completed,
        completedAt: completed ? new Date() : null,
        completedBy: completed ? String(participantId) : null,
        notes: notes || null,
        createdBy: String(participantId)
      }
    });

    // Check if all participants have completed this task for auto-completion
    if (completed) {
      if (checklistItem?.participantOnly) {
        // CRITICAL FIX: Count ONLY participants assigned to events for this specific course
        // This matches the logic in checklist-progress.js (lines 129-164)
        const [totalParticipants, completedParticipants] = await Promise.all([
          // Count participants assigned to events with this courseId (active only)
          prisma.project_participants.count({
            where: {
              projectId: projectParticipant.projectId,
              status: 'active',
              OR: [
                // Participants in groups assigned to events with this courseId
                {
                  group: {
                    some: {
                      group: {
                        event_groups: {
                          some: {
                            event: {
                              courseId: checklistItem.courseId,
                              projectId: projectParticipant.projectId
                            }
                          }
                        }
                      }
                    }
                  }
                },
                // Participants directly assigned to events with this courseId
                {
                  event_attendees: {
                    some: {
                      event: {
                        courseId: checklistItem.courseId,
                        projectId: projectParticipant.projectId
                      }
                    }
                  }
                }
              ]
            }
          }),
          // Count completed participants for this checklist item
          prisma.project_participants_course_checklist_progress.count({
            where: {
              projectId: projectParticipant.projectId,
              checklistItemId: checklistItem.id,
              completed: true,
              // Only count active participants
              participant: {
                status: 'active'
              }
            }
          })
        ]);

        // If all course-assigned active participants completed, auto-complete the main task
        if (completedParticipants === totalParticipants && totalParticipants > 0) {
          await prisma.project_course_checklist_progress.upsert({
            where: {
              projectId_checklistItemId: {
                projectId: projectParticipant.projectId,
                checklistItemId: checklistItem.id
              }
            },
            update: {
              completed: true,
              completedAt: new Date(),
              completedBy: 'auto-system',
              updatedAt: new Date()
            },
            create: {
              projectId: projectParticipant.projectId,
              checklistItemId: checklistItem.id,
              completed: true,
              completedAt: new Date(),
              completedBy: 'auto-system',
              createdBy: 'auto-system'
            }
          });
        }
      }
    }

    return res.status(200).json({ success: true, progress: progressRecord });
  } catch (error) {
    console.error('Error updating participant checklist progress:', error);
    return res.status(500).json({ 
      message: 'Failed to update checklist progress',
      error: error.message 
    });
  }
}