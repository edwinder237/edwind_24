import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id, key } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectClock } from '../../../lib/projects/projectClock.js';
import { lengthOf, modulesDone, MODULES_WITH_LENGTH } from '../../../lib/learning/courseProgress.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { participantId: key('The participant'), projectId: id('The project\'s number') } } },
  GET: async (req, res) => {
    const { participantId, projectId } = req.query;

    // The project must be one of the caller's organization.
    // Courses and progress are read only where they are the caller's too.
    const project = await requireProject(req, projectId, { select: { id: true, project_settings: { select: { timezone: true } } } });
    const { dayOf } = projectClock(project.project_settings?.timezone);
    const subOrganizationIds = readSubOrganizationIds(req.orgContext);
    const ownCourse = { sub_organizationId: { in: subOrganizationIds } };

    // The person must be enrolled in the project
    const participant = await prisma.project_participants.findFirst({
      where: {
        projectId: project.id,
        participant: { id: participantId }, // Use relation to find by participants.id
        status: {
          not: 'removed'
        }
      },
      select: { id: true }
    });

    if (!participant) {
      throw new NotFoundError('Participant not found in this project');
    }

    // Get all course progress for this participant (not just from project_participants relation)
    const [allParticipantProgress, eventCourses] = await Promise.all([
      // Get all course progress for this participant across the system
      prisma.courses_enrollee_progress.findMany({
        where: {
          enrollee: {
            participant: { id: participantId },
            project: { sub_organizationId: { in: subOrganizationIds } }
          },
          course: ownCourse
        },
        include: {
          enrollee: { select: { projectId: true } },
          course: { include: { modules: MODULES_WITH_LENGTH } }
        }
      }),

      // Get courses from events the participant is assigned to (with module progress and attendance)
      prisma.events.findMany({
        where: {
          projectId: project.id,
          courseId: { not: null },
          course: ownCourse,
          OR: [
            {
              event_attendees: {
                some: {
                  enrollee: {
                    participant: { id: participantId }
                  }
                }
              }
            },
            {
              event_groups: {
                some: {
                  groups: {
                    participants: {
                      some: {
                        participant: {
                          participant: { id: participantId }
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        },
        include: {
          course: {
            include: {
              modules: MODULES_WITH_LENGTH
            }
          },
          event_module_progress: {
            where: { completed: true }
          },
          event_attendees: {
            where: {
              enrollee: {
                participant: { id: participantId }
              }
            },
            select: {
              attendance_status: true
            }
          }
        }
      })
    ]);

    // Each course once. What is saved about it comes first. Each project counts for itself: what another one says is
    // only shown for a course that isn't given in this one
    const isHere = ({ enrollee }) => enrollee.projectId === project.id;
    const coursesHere = new Set([...allParticipantProgress.filter(isHere), ...eventCourses].map(({ courseId }) => courseId));
    const courseMap = new Map();
    for (const progress of allParticipantProgress) {
      const { course, completed, lastUpdated } = progress;
      if ((coursesHere.has(course.id) && !isHere(progress)) || courseMap.get(course.id)?.completed) continue;
      courseMap.set(course.id, {
        id: course.id,
        title: course.title,
        completed,
        score: null,
        duration: lengthOf(course),
        date: lastUpdated ? dayOf(lastUpdated) : null,
        source: 'enrolled'
      });
    }

    // Then their sessions in this project, all those of a course together
    for (const sessions of Map.groupBy(eventCourses, ({ courseId }) => courseId).values()) {
      const { course } = sessions[0];
      const { totalModules, completedModules, isDone } = modulesDone(course.modules, sessions);
      // A course in which there is nothing to do is complete for who was there
      const wasThere = sessions.some(({ event_attendees: [seat] }) => ['present', 'late'].includes(seat?.attendance_status));
      const isComplete = isDone || (totalModules === 0 && wasThere);
      const progress = { completedModules, totalModules, progressPercentage: isComplete ? 100 : (completedModules / (totalModules || 1)) * 100 };

      const saved = courseMap.get(course.id);
      if (saved) {
        saved.completed ||= isDone;
        if (totalModules > 0) Object.assign(saved, progress);
      } else {
        courseMap.set(course.id, {
          id: course.id,
          title: course.title,
          completed: isComplete,
          ...progress,
          score: null,
          duration: lengthOf(course),
          date: null, // A course with progress has its day above
          source: 'event'
        });
      }
    }

    const activities = Array.from(courseMap.values());

    res.status(200).json({
      success: true,
      activities: activities
    });

  }
});
