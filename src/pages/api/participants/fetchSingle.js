/**
 * ============================================
 * GET /api/participants/fetchSingle
 * ============================================
 *
 * Fetches a single participant with all related data including:
 * - Projects enrolled in
 * - Courses with completion status
 * - Curriculums with progress
 * - Events with attendance
 * - Assessment scores
 * - Checklist items
 *
 * All of it through req.db: what an older link names of another organization is left out of every list, and a link that
 * can be empty is empty then.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { key } from '../../../lib/api/accepts.js';
import { projectStatusOf } from '../../../constants/index.js';
import { minutesOf, MODULES_WITH_LENGTH } from '../../../lib/learning/courseProgress.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { participantId: key('The participant') } } },
  GET: async (req, res) => {
  const { participantId } = req.query;

    const participant = await req.db.participants.findFirst({
      where: { id: participantId },
      include: {
        role: {
          select: {
            id: true,
            title: true,
            description: true
          }
        },
        training_recipient: {
          select: {
            id: true,
            name: true,
            industry: true,
            address: true
          }
        },
        toolAccesses: {
          where: { isActive: true },
          select: {
            id: true,
            tool: true,
            toolType: true,
            toolUrl: true,
            toolDescription: true,
            username: true,
            isActive: true
          }
        }
      }
    });

    if (!participant) {
      return res.status(404).json({
        success: false,
        message: 'Participant not found'
      });
    }

    // Get all projects the participant is enrolled in with enrollment details
    const projectParticipants = await req.db.project_participants.findMany({
      where: { participantId },
      include: {
        project: {
          select: {
            id: true,
            title: true,
            projectStatus: true,
            startDate: true,
            endDate: true,
            trainingRecipientId: true,
            project_settings: { select: { timezone: true } },
            project_curriculums: {
              include: {
                curriculum: {
                  select: {
                    id: true,
                    title: true,
                    description: true,
                    curriculum_courses: {
                      include: {
                        course: {
                          select: {
                            id: true,
                            title: true,
                            duration: true
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        },
        group: {
          include: {
            group: {
              select: {
                id: true,
                groupName: true,
                chipColor: true
              }
            }
          }
        },
        courses_enrollee_progress: {
          include: {
            course: {
              select: {
                id: true,
                title: true,
                modules: MODULES_WITH_LENGTH,
                CourseType: true,
                level: true
              }
            }
          }
        },
        event_attendees: {
          include: {
            event: {
              select: {
                id: true,
                title: true,
                start: true,
                end: true,
                eventType: true,
                eventStatus: true,
                courseId: true,
                course: { select: { id: true, title: true } }
              }
            }
          }
        },
        assessment_scores: {
          include: {
            courseAssessment: {
              include: {
                course: {
                  select: {
                    id: true,
                    title: true
                  }
                }
              }
            },
            instructor: {
              select: {
                id: true,
                firstName: true,
                lastName: true
              }
            }
          },
          orderBy: {
            assessmentDate: 'desc'
          }
        },
        checklist_progress: {
          include: {
            checklistItem: {
              include: {
                course: {
                  select: {
                    id: true,
                    title: true
                  }
                }
              }
            }
          }
        }
      }
    });

    // Get additional event attendance data for events the participant attended via groups
    const groupAttendedEvents = await req.db.events.findMany({
      where: {
        project: {
          participants: {
            some: {
              participantId: participantId
            }
          }
        },
        event_groups: {
          some: {
            groups: {
              participants: {
                some: {
                  participant: {
                    participantId: participantId,
                    status: { not: 'removed' } // who left is in no group of the project any more
                  }
                }
              }
            }
          }
        }
      },
      select: {
        id: true,
        title: true,
        start: true,
        end: true,
        eventType: true,
        eventStatus: true,
        courseId: true,
        course: { select: { id: true, title: true } },
        project: { select: { project_settings: { select: { timezone: true } } } },
        event_attendees: {
          where: {
            enrollee: {
              participantId: participantId
            }
          },
          select: {
            attendance_status: true
          }
        }
      }
    });

    // Process and aggregate the data
    const projects = projectParticipants.map(pp => {
      const curriculums = pp.project.project_curriculums.map(({ curriculum }) => {
        const courses = curriculum.curriculum_courses.map(({ course }) => ({
          id: course.id,
          title: course.title,
          duration: course.duration
        }));

        return {
          id: curriculum.id,
          title: curriculum.title,
          description: curriculum.description,
          courseCount: courses.length,
          courses
        };
      });

      return {
        id: pp.project.id,
        title: pp.project.title,
        status: projectStatusOf(pp.project.projectStatus),
        enrollmentStatus: pp.status,
        startDate: pp.project.startDate,
        endDate: pp.project.endDate,
        // In which its days and hours are shown
        timezone: pp.project.project_settings?.timezone ?? null,
        groups: pp.status === 'removed' ? [] : pp.group.map(g => ({
          id: g.group.id,
          name: g.group.groupName,
          color: g.group.chipColor
        })),
        curriculums
      };
    });

    // Aggregate courses across all projects
    const coursesMap = new Map();
    projectParticipants.forEach(pp => {
      pp.courses_enrollee_progress.forEach(cep => {
        const courseId = cep.course.id;
        if (!coursesMap.has(courseId)) {
          coursesMap.set(courseId, {
            id: courseId,
            title: cep.course.title,
            duration: minutesOf(cep.course) || null,
            type: cep.course.CourseType,
            level: cep.course.level,
            completed: cep.completed,
            projectId: pp.project.id,
            projectTitle: pp.project.title,
            lastUpdated: cep.lastUpdated
          });
        } else if (cep.completed && !coursesMap.get(courseId).completed) {
          // Update if this enrollment shows completed
          coursesMap.get(courseId).completed = true;
          coursesMap.get(courseId).lastUpdated = cep.lastUpdated;
        }
      });
    });
    const courses = Array.from(coursesMap.values());

    // Aggregate events across all projects
    const eventsMap = new Map();
    projectParticipants.forEach(pp => {
      pp.event_attendees.forEach(ea => {
        const eventId = ea.event.id;
        const { course } = ea.event;
        if (!eventsMap.has(eventId)) {
          eventsMap.set(eventId, {
            id: eventId,
            title: ea.event.title,
            start: ea.event.start,
            end: ea.event.end,
            timezone: pp.project.project_settings?.timezone ?? null,
            eventType: ea.event.eventType,
            eventStatus: ea.event.eventStatus,
            attendanceStatus: ea.attendance_status,
            courseId: course?.id ?? null,
            courseTitle: course?.title,
            projectId: pp.project.id,
            projectTitle: pp.project.title
          });
        }
      });
    });

    // Add group-attended events
    groupAttendedEvents.forEach(event => {
      if (!eventsMap.has(event.id)) {
        const { course } = event;
        eventsMap.set(event.id, {
          id: event.id,
          title: event.title,
          start: event.start,
          end: event.end,
          timezone: event.project.project_settings?.timezone ?? null,
          eventType: event.eventType,
          eventStatus: event.eventStatus,
          attendanceStatus: event.event_attendees[0]?.attendance_status || 'scheduled',
          courseId: course?.id ?? null,
          courseTitle: course?.title
        });
      }
    });
    const events = Array.from(eventsMap.values()).sort((a, b) =>
      new Date(b.start) - new Date(a.start)
    );

    // Aggregate assessments across all projects
    const assessments = [];
    projectParticipants.forEach(pp => {
      pp.assessment_scores.forEach(score => {
        assessments.push({
          id: score.id,
          assessmentId: score.courseAssessmentId,
          assessmentTitle: score.courseAssessment.title,
          courseId: score.courseAssessment.course.id,
          courseTitle: score.courseAssessment.course.title,
          scoreEarned: score.scoreEarned,
          scoreMaximum: score.scoreMaximum,
          scorePercentage: score.scorePercentage,
          passed: score.passed,
          attemptNumber: score.attemptNumber,
          assessmentDate: score.assessmentDate,
          feedback: score.feedback,
          instructorName: score.instructor
            ? `${score.instructor.firstName} ${score.instructor.lastName}`
            : null,
          projectId: pp.project.id,
          projectTitle: pp.project.title
        });
      });
    });

    // Aggregate checklist items
    const checklistItems = [];
    projectParticipants.forEach(pp => {
      pp.checklist_progress.forEach(cp => {
        checklistItems.push({
          id: cp.id,
          itemId: cp.checklistItem.id,
          title: cp.checklistItem.title,
          description: cp.checklistItem.description,
          category: cp.checklistItem.category,
          completed: cp.completed,
          completedAt: cp.completedAt,
          courseId: cp.checklistItem.course?.id,
          courseTitle: cp.checklistItem.course?.title,
          projectId: pp.project.id,
          projectTitle: pp.project.title
        });
      });
    });

    // Calculate statistics
    const stats = {
      totalProjects: projects.length,
      activeProjects: projects.filter(p => p.enrollmentStatus === 'active').length,
      totalCourses: courses.length,
      completedCourses: courses.filter(c => c.completed).length,
      totalEvents: events.length,
      attendedEvents: events.filter(e => e.attendanceStatus === 'present' || e.attendanceStatus === 'late').length,
      totalAssessments: assessments.length,
      passedAssessments: assessments.filter(a => a.passed).length,
      averageScore: assessments.length > 0
        ? (assessments.reduce((sum, a) => sum + a.scorePercentage, 0) / assessments.length).toFixed(1)
        : 0,
      checklistProgress: checklistItems.length > 0
        ? ((checklistItems.filter(c => c.completed).length / checklistItems.length) * 100).toFixed(0)
        : 0
    };

    // Get all unique curriculums from the participant's projects
    const curriculumsMap = new Map();
    projects.forEach(project => {
      project.curriculums.forEach(curriculum => {
        if (!curriculumsMap.has(curriculum.id)) {
          // Calculate completion for this curriculum
          const curriculumCourseIds = curriculum.courses.map(c => c.id);
          const completedCurriculumCourses = courses.filter(
            c => curriculumCourseIds.includes(c.id) && c.completed
          ).length;

          curriculumsMap.set(curriculum.id, {
            ...curriculum,
            completedCourses: completedCurriculumCourses,
            totalCourses: curriculum.courseCount,
            progress: curriculum.courseCount > 0
              ? Math.round((completedCurriculumCourses / curriculum.courseCount) * 100)
              : 0,
            projectId: project.id,
            projectTitle: project.title
          });
        }
      });
    });
    const curriculums = Array.from(curriculumsMap.values());

    return res.status(200).json({
      success: true,
      participant: {
        id: participant.id,
        firstName: participant.firstName,
        middleName: participant.middleName,
        lastName: participant.lastName,
        email: participant.email,
        status: participant.participantStatus,
        type: participant.participantType,
        department: participant.derpartement,
        tag: participant.tag,
        notes: participant.notes,
        profileImg: participant.profileImg,
        role: participant.role,
        trainingRecipient: participant.training_recipient,
        toolAccesses: participant.toolAccesses,
        createdAt: participant.createdAt,
        lastUpdated: participant.lastUpdated
      },
      projects,
      courses,
      curriculums,
      events,
      assessments,
      checklistItems,
      stats
    });
  }
});
