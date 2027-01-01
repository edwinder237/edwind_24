/**
 * ============================================
 * /api/projects/checklist-progress
 * ============================================
 *
 * Manages project checklist progress (both course and curriculum items).
 * FIXED: Previously leaked checklist data across organizations.
 *
 * Methods:
 * - GET: Fetch checklist progress for a project
 * - POST: Create or update checklist progress
 * - PUT: Update existing progress
 * - DELETE: Delete progress record
 */

import { Prisma } from "@prisma/client";
import { createHandler } from '../../../lib/api/createHandler';
import { id, oneOf, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { requireOwnRecord } from '../../../lib/learning/ownRecords';
import { withoutOlderLinks } from '../../../lib/prisma/olderLinks.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

const ITEM_MODULE = Object.freeze({ select: { id: true, title: true } });
/** An item of a copied course may still point at the original course's module: shown when that is the organization's own */
const shown = (item) => withoutOlderLinks(item, ['module']);

// GET - Fetch checklist progress for a project (both course and curriculum items)
async function handleGet(req, res) {
  const { projectId } = req.query;

  // The project must be one of the caller's organization
  await requireProject(req, projectId, { select: { id: true } });

  try {
    // OPTIMIZATION 2: Use select to reduce payload size
    // Only fetch fields that are actually needed for the response
    const project = await req.db.projects.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        project_curriculums: {
          select: {
            curriculum: {
              select: {
                title: true,
                curriculum_checklist_items: {
                  select: {
                    id: true,
                    title: true,
                    description: true,
                    itemOrder: true,
                    createdAt: true,
                    priority: true,
                    category: true
                  }
                },
                curriculum_courses: {
                  select: {
                    course: {
                      select: {
                        id: true,
                        title: true,
                        course_checklist_items: {
                          select: {
                            id: true,
                            title: true,
                            description: true,
                            courseId: true,
                            participantOnly: true,
                            itemOrder: true,
                            createdAt: true,
                            priority: true,
                            category: true,
                            moduleId: true,
                            module: ITEM_MODULE
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    });

    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    // Get all COURSE checklist item IDs
    const courseChecklistItemIds = [];
    project.project_curriculums.forEach(projectCurriculum => {
      projectCurriculum.curriculum.curriculum_courses.forEach(curriculumCourse => {
        curriculumCourse.course.course_checklist_items.forEach(item => {
          courseChecklistItemIds.push(item.id);
        });
      });
    });

    // Get all CURRICULUM checklist item IDs
    const curriculumChecklistItemIds = [];
    project.project_curriculums.forEach(projectCurriculum => {
      projectCurriculum.curriculum.curriculum_checklist_items.forEach(item => {
        curriculumChecklistItemIds.push(item.id);
      });
    });

    // OPTIMIZATION 3: Fetch progress records in parallel using Promise.all
    const [courseProgressRecords, curriculumProgressRecords] = await Promise.all([
      // Get progress records for COURSE checklist items
      req.db.project_course_checklist_progress.findMany({
        where: {
          projectId,
          checklistItemId: { in: courseChecklistItemIds }
        }
      }),
      // Get progress records for CURRICULUM checklist items
      req.db.project_curriculum_checklist_progress.findMany({
        where: {
          projectId,
          checklistItemId: { in: curriculumChecklistItemIds }
        }
      })
    ]);

    // Create progress maps for quick lookup
    const courseProgressMap = {};
    courseProgressRecords.forEach(progress => {
      courseProgressMap[progress.checklistItemId] = progress;
    });

    const curriculumProgressMap = {};
    curriculumProgressRecords.forEach(progress => {
      curriculumProgressMap[progress.checklistItemId] = progress;
    });

    // Get participant progress for participant-only items
    const participantOnlyItemIds = [];
    project.project_curriculums.forEach(projectCurriculum => {
      projectCurriculum.curriculum.curriculum_courses.forEach(curriculumCourse => {
        curriculumCourse.course.course_checklist_items.forEach(item => {
          if (item.participantOnly) {
            participantOnlyItemIds.push(item.id);
          }
        });
      });
    });

    // OPTIMIZATION 1: Batch participant count queries
    // Instead of N queries (one per participant-only item), do 2 queries total
    // Get active participant data for participant-only items
    const participantProgress = await req.db.project_participants_course_checklist_progress.findMany({
      where: {
        projectId,
        checklistItemId: { in: participantOnlyItemIds },
        participant: { status: 'active' }
      }
    });

    // Create participant progress map for quick lookup
    const participantProgressMap = {};

    // STEP 1: Batch fetch all checklist items with their courseIds
    const checklistItemsWithCourses = participantOnlyItemIds.length > 0
      ? await req.db.course_checklist_items.findMany({
          where: { id: { in: participantOnlyItemIds } },
          select: { id: true, courseId: true }
        })
      : [];

    // Create item ID to course ID mapping
    const itemToCourseMap = {};
    checklistItemsWithCourses.forEach(item => {
      itemToCourseMap[item.id] = item.courseId;
    });

    // STEP 2: Get unique course IDs
    const uniqueCourseIds = [...new Set(checklistItemsWithCourses.map(item => item.courseId))];

    // STEP 3: Batch fetch participant counts for all courses in a single query
    // Using raw SQL for optimal performance with complex joins
    if (uniqueCourseIds.length > 0) {
      // Past req.db, which has no words for it: the project and the courses were found above, as the caller's own
      const courseParticipantCounts = await req.db.$raw.$queryRaw(
        Prisma.sql`
          SELECT DISTINCT
            e."courseId",
            COUNT(DISTINCT pp.id)::int as participant_count
          FROM events e
          LEFT JOIN event_groups eg ON eg."eventsId" = e.id
          LEFT JOIN group_participants gp ON gp."groupId" = eg."groupId"
          LEFT JOIN event_attendees ea ON ea."eventsId" = e.id
          LEFT JOIN project_participants pp ON (
            pp.id = gp."participantId" OR pp.id = ea."enrolleeId"
          ) AND pp.status = 'active' AND pp."projectId" = ${projectId}
          WHERE e."projectId" = ${projectId}
            AND e."courseId" = ANY(${uniqueCourseIds})
          GROUP BY e."courseId"
        `
      );

      // Create course participant count map
      const courseCountMap = {};
      courseParticipantCounts.forEach(row => {
        courseCountMap[row.courseId] = parseInt(row.participant_count) || 0;
      });

      // STEP 4: Map participant counts back to checklist items
      participantOnlyItemIds.forEach(itemId => {
        const courseId = itemToCourseMap[itemId];
        const participantCount = courseCountMap[courseId] || 0;

        participantProgressMap[itemId] = {
          completed: 0,
          total: participantCount
        };
      });
    }

    // Count completed participants for each item
    participantProgress.forEach(progress => {
      if (progress.completed && participantProgressMap[progress.checklistItemId]) {
        participantProgressMap[progress.checklistItemId].completed++;
      }
    });

    // Flatten all checklist items (CURRICULUM + COURSE items)
    const checklistItems = [];

    project.project_curriculums.forEach(projectCurriculum => {
      // Add CURRICULUM checklist items first
      projectCurriculum.curriculum.curriculum_checklist_items.forEach(item => {
        const progress = curriculumProgressMap[item.id] || null;

        checklistItems.push({
          ...item,
          curriculumName: projectCurriculum.curriculum.title,
          completed: progress?.completed || false,
          completedAt: progress?.completedAt || null,
          completedBy: progress?.completedBy || null,
          notes: progress?.notes || null,
          progressId: progress?.id || null,
          itemType: 'curriculum', // Flag to distinguish item type
          participantOnly: false
        });
      });

      // Then add COURSE checklist items
      projectCurriculum.curriculum.curriculum_courses.forEach(curriculumCourse => {
        curriculumCourse.course.course_checklist_items.forEach(item => {
          const progress = courseProgressMap[item.id] || null;
          const participantCompletion = participantProgressMap[item.id];

          // Determine completion status
          let isCompleted = progress?.completed || false;

          // Auto-complete participant-only items when all active participants complete
          if (item.participantOnly && participantCompletion) {
            const { completed, total } = participantCompletion;
            const allParticipantsCompleted = completed === total && total > 0;

            // Auto-update the main progress if all participants completed but main task isn't marked complete
            if (allParticipantsCompleted && !isCompleted) {
              // Update the main task progress
              req.db.project_course_checklist_progress.upsert({
                where: {
                  projectId_checklistItemId: {
                    projectId,
                    checklistItemId: item.id
                  }
                },
                update: {
                  completed: true,
                  completedAt: new Date(),
                  completedBy: 'auto-system',
                  updatedAt: new Date()
                },
                create: {
                  projectId,
                  checklistItemId: item.id,
                  completed: true,
                  completedAt: new Date(),
                  completedBy: 'auto-system',
                  createdBy: 'auto-system'
                }
              }).catch(error => logFailure('Error auto-updating checklist item:', error, req));
            }

            isCompleted = allParticipantsCompleted;
          }

          checklistItems.push({
            ...shown(item),
            courseName: curriculumCourse.course.title,
            curriculumName: projectCurriculum.curriculum.title,
            completed: isCompleted,
            completedAt: progress?.completedAt || null,
            completedBy: progress?.completedBy || null,
            notes: progress?.notes || null,
            progressId: progress?.id || null,
            itemType: 'course', // Flag to distinguish item type
            participantOnly: item.participantOnly || false,
            participantCompletionCount: participantCompletion || null
          });
        });
      });
    });

    return res.status(200).json(checklistItems);
  } catch (error) {
    logFailure('Error fetching project checklist progress:', error, req);
    return res.status(500).json({ 
      message: 'Error fetching checklist progress'
    });
  }
}

// What a save changes: a tick doesn't send the note, so the note stays. Who completed an item and when is the
// signed-in person and now, unless it was completed before (saving a note keeps both)
function whatChanges({ completed, notes }, before, orgContext) {
  const isNew = completed && !before?.completed;
  return {
    completed,
    ...(isNew && { completedAt: new Date(), completedBy: orgContext.userId }),
    ...(completed === false && { completedAt: null, completedBy: null }),
    notes
  };
}

// POST - Create or update checklist progress
async function handlePost(req, res) {
  const { projectId, checklistItemId: itemId, itemType } = req.body;
  const { orgContext } = req;

  // The project must be one of the caller's organization, and so must the course or the curriculum that the item is of
  await requireProject(req, projectId, { select: { id: true } });
  await requireOwnRecord(req.db, itemType === 'curriculum' ? 'curriculum_checklist_items' : 'course_checklist_items', itemId, 'Checklist item');

  try {
    let progress;

    const progressTable = itemType === 'curriculum'
      ? req.db.project_curriculum_checklist_progress
      : req.db.project_course_checklist_progress;
    const before = await progressTable.findUnique({
      where: { projectId_checklistItemId: { projectId, checklistItemId: itemId } },
      select: { completed: true }
    });
    const changes = whatChanges(req.body, before, orgContext);

    // Determine which table to update based on itemType
    if (itemType === 'curriculum') {
      // Update curriculum checklist progress
      progress = await req.db.project_curriculum_checklist_progress.upsert({
        where: {
          projectId_checklistItemId: {
            projectId,
            checklistItemId: itemId
          }
        },
        update: {
          ...changes,
          updatedBy: orgContext.userId,
          updatedAt: new Date()
        },
        create: {
          projectId,
          checklistItemId: itemId,
          ...changes,
          createdBy: orgContext.userId
        },
        include: {
          checklistItem: true
        }
      });
    } else {
      // Default to course checklist progress (backward compatibility)
      progress = await req.db.project_course_checklist_progress.upsert({
        where: {
          projectId_checklistItemId: {
            projectId,
            checklistItemId: itemId
          }
        },
        update: {
          ...changes,
          updatedAt: new Date()
        },
        create: {
          projectId,
          checklistItemId: itemId,
          ...changes,
          createdBy: orgContext.userId
        },
        include: {
          checklistItem: {
            include: {
              module: ITEM_MODULE,
              course: true
            }
          }
        }
      });
    }

    return res.status(200).json({
      message: 'Checklist progress updated successfully',
      progress: itemType === 'curriculum' ? progress : { ...progress, checklistItem: shown(progress.checklistItem) }
    });
  } catch (error) {
    logFailure('Error updating checklist progress:', error, req);
    return res.status(500).json({
      message: 'Error updating checklist progress'
    });
  }
}

// PUT - Update existing progress
async function handlePut(req, res) {
  // Asked for with its item, so that the item has to be the caller's too, and not only the project
  const ownProgress = await req.db.project_course_checklist_progress.findFirst({
    where: { id: req.query.id },
    select: { id: true, completed: true, checklistItem: { select: { id: true } } }
  });

  if (!ownProgress) {
    return res.status(404).json({ message: 'Progress record not found' });
  }

  try {
    const progress = await req.db.project_course_checklist_progress.update({
      where: { id: ownProgress.id },
      data: {
        ...whatChanges(req.body, ownProgress, req.orgContext),
        updatedAt: new Date()
      },
      include: {
        checklistItem: {
          include: {
            module: ITEM_MODULE,
            course: true
          }
        }
      }
    });

    return res.status(200).json({
      message: 'Checklist progress updated successfully',
      progress: { ...progress, checklistItem: shown(progress.checklistItem) }
    });
  } catch (error) {
    logFailure('Error updating checklist progress:', error, req);
    return res.status(500).json({ 
      message: 'Error updating checklist progress'
    });
  }
}

// DELETE - Delete progress record
async function handleDelete(req, res) {
  // Asked for with its item, as above
  const ownProgress = await req.db.project_course_checklist_progress.findFirst({
    where: { id: req.query.id },
    select: { id: true, checklistItem: { select: { id: true } } }
  });

  if (!ownProgress) {
    return res.status(404).json({ message: 'Progress record not found' });
  }

  try {
    await req.db.project_course_checklist_progress.delete({
      where: { id: ownProgress.id }
    });

    return res.status(200).json({
      message: 'Checklist progress deleted successfully'
    });
  } catch (error) {
    logFailure('Error deleting checklist progress:', error, req);
    return res.status(500).json({
      message: 'Error deleting checklist progress'
    });
  }
}

const projectId = id('The project\'s number');
const byNumber = { id: id('The number of the progress') };
// The note is as long as the database keeps it
const progress = { completed: optional(yesNo('Completed'), { empty: false }), notes: optional(text('The note', { max: 160 })) };

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { projectId } },
    POST: {
      body: {
        projectId,
        checklistItemId: id('The checklist item\'s number'),
        itemType: optional(oneOf('Whose item it is', ['course', 'curriculum'])),
        ...progress
      }
    },
    PUT: { query: byNumber, body: progress },
    DELETE: { query: byNumber }
  },
  GET: handleGet,
  POST: handlePost,
  PUT: handlePut,
  DELETE: handleDelete
});