import { createHandler } from '../../../lib/api/createHandler';
import { foundIn, id, key, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { toRecordId } from '../../../lib/prisma/tenancy.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

const projectId = optional(id('The project\'s number'));

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { participantId: key('The participant'), projectId } },
    PUT: {
      body: {
        // The person, or the number of their enrolment: the checklist sends that one
        participantId: foundIn(key('The participant'), (sent) => (typeof sent === 'number' ? String(sent) : sent)),
        projectId,
        checklistItemId: id('The checklist item\'s number'),
        completed: yesNo('Completed'),
        notes: optional(text('The note', { max: 500 }))
      }
    }
  },
  GET: async (req, res) => {
    return await getParticipantChecklistItems(req, res);
  },
  PUT: async (req, res) => {
    return await updateParticipantChecklistProgress(req, res);
  }
});

// The person's enrolments: the one in the project named, or all of them when no project is named
const enrolmentWhere = (person, projectId) => ({ ...person, ...(projectId && { projectId }) });

// GET - Fetch participant-only checklist items for a specific participant.
// With projectId: what that project asks of them. Without: all their projects in the organization.
async function getParticipantChecklistItems(req, res) {
  const { participantId, projectId } = req.query;

  const where = enrolmentWhere({ participant: { id: participantId } }, projectId);

  try {
    const enrolments = await req.db.project_participants.findMany({
      where,
      select: { id: true, projectId: true }
    });

    if (enrolments.length === 0) {
      return res.status(404).json({ message: 'Project participant not found' });
    }

    const enrolmentIds = enrolments.map(enrolment => enrolment.id);

    const [enrolledCourses, eventCourses] = await Promise.all([
      req.db.courses_enrollee_progress.findMany({
        where: { enrolleeId: { in: enrolmentIds } },
        select: { courseId: true }
      }),
      req.db.events.findMany({
        where: {
          OR: enrolments.map(enrolment => ({
            projectId: enrolment.projectId,
            event_attendees: { some: { enrolleeId: enrolment.id } }
          })),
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

    const checklistItems = await req.db.course_checklist_items.findMany({
      where: {
        courseId: { in: courseIds },
        participantOnly: true
      },
      include: {
        course: { select: { id: true, title: true } },
        module: { select: { id: true, title: true } },
        participant_progress: {
          where: {
            OR: enrolments.map(enrolment => ({
              projectId: enrolment.projectId,
              participantId: enrolment.id
            }))
          },
          // Over several projects, a mark that is set comes first
          orderBy: { completed: 'desc' },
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
        moduleId: item.module ? item.moduleId : null,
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
    logFailure('Error fetching participant checklist items:', error, req);
    return res.status(500).json({ 
      message: 'Failed to fetch checklist items'
    });
  }
}

async function updateParticipantChecklistProgress(req, res) {
  const { participantId, checklistItemId, completed, notes, projectId } = req.body;

  // The enrolment must be in the project named, if there is one. A number is the enrolment's own id; anything else is
  // the person's id.
  const enrolmentId = toRecordId(participantId);
  if (enrolmentId === null && !projectId) {
    return res.status(400).json({ message: 'Project ID is required' });
  }
  const where = enrolmentWhere(
    enrolmentId !== null ? { id: enrolmentId } : { participant: { id: participantId } },
    projectId
  );

  try {
    const projectParticipant = await req.db.project_participants.findFirst({
      where,
      select: { id: true, projectId: true }
    });

    if (!projectParticipant) {
      return res.status(404).json({ message: 'Project participant not found' });
    }

    const checklistItem = await req.db.course_checklist_items.findFirst({
      where: { id: checklistItemId },
      select: { id: true, participantOnly: true, courseId: true }
    });

    if (!checklistItem) {
      return res.status(404).json({ message: 'Checklist item not found' });
    }

    const progressRecord = await req.db.project_participants_course_checklist_progress.upsert({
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
        completedBy: completed ? participantId : null,
        notes, // a tick doesn't send the note
        updatedBy: participantId
      },
      create: {
        projectId: projectParticipant.projectId,
        participantId: projectParticipant.id,
        checklistItemId: checklistItem.id,
        completed,
        completedAt: completed ? new Date() : null,
        completedBy: completed ? participantId : null,
        notes,
        createdBy: participantId
      }
    });

    // Check if all participants have completed this task for auto-completion
    if (completed) {
      if (checklistItem?.participantOnly) {
        // Count ONLY participants assigned to events for this specific course
        // This matches the logic in checklist-progress.js (lines 129-164)
        const [totalParticipants, completedParticipants] = await Promise.all([
          // Count participants assigned to events with this courseId (active only)
          req.db.project_participants.count({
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
          req.db.project_participants_course_checklist_progress.count({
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
          await req.db.project_course_checklist_progress.upsert({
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
    logFailure('Error updating participant checklist progress:', error, req);
    return res.status(500).json({ 
      message: 'Failed to update checklist progress'
    });
  }
}