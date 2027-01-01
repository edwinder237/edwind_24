import prisma from '../../../lib/prisma';
import { STAYS, id, optional, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireEnrollee } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  accepts: {
    GET: {
      query: {
        participantId: id('The participant\'s number in the project'),
        courseId: optional(id('The course\'s number'), { empty: STAYS }),
        currentOnly: optional(yesNo('Whether only the current scores are asked')),
      },
    },
  },
  GET: async (req, res) => {
    const { participantId, courseId, currentOnly } = req.query;

    const subOrganizationIds = readSubOrganizationIds(req.orgContext);

    // Get the project participant to find their project and curriculum
    // The enrolment must be in a project of the caller's organization
    const projectParticipant = await requireEnrollee(req, participantId, {
      include: {
        project: {
          include: {
            project_curriculums: {
              include: {
                curriculum: {
                  include: {
                    curriculum_courses: {
                      // Only courses of the caller's organization: an assessment belongs to its course
                      where: { course: { sub_organizationId: { in: subOrganizationIds } } },
                      include: {
                        course: {
                          include: {
                            course_assessments: {
                              where: {
                                isActive: true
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
        }
      }
    });

    const parsedParticipantId = projectParticipant.id;

    // Get project-level assessment overrides for this project
    const projectOverrides = await prisma.project_assessment_config.findMany({
      where: {
        projectId: projectParticipant.project.id
      }
    });

    // Create a map of assessment overrides for quick lookup
    const overrideMap = {};
    projectOverrides.forEach(override => {
      overrideMap[override.courseAssessmentId] = override.isActive;
    });

    // Collect all assessments from project's curriculum courses
    const allAssessments = [];
    projectParticipant.project.project_curriculums.forEach(projCurr => {
      projCurr.curriculum.curriculum_courses.forEach(currCourse => {
        currCourse.course.course_assessments.forEach(assessment => {
          // Check if there's a project-level override
          const hasOverride = overrideMap.hasOwnProperty(assessment.id);
          const isActiveForProject = hasOverride
            ? overrideMap[assessment.id]  // Use project override
            : assessment.isActive;        // Use course-level setting

          // Include ALL assessments (both enabled and disabled)
          // This allows users to see disabled assessments and re-enable them
          allAssessments.push({
            ...assessment,
            isActive: isActiveForProject,
            hasProjectOverride: hasOverride,
            course: {
              id: currCourse.course.id,
              title: currCourse.course.title,
              cuid: currCourse.course.cuid
            }
          });
        });
      });
    });

    // Build where clause for existing scores
    // Scores of this enrolment, for assessments of the caller's own courses
    const scoreWhereClause = {
      participantId: parsedParticipantId,
      courseAssessment: { course: { sub_organizationId: { in: subOrganizationIds } } }
    };

    // Filter by course if provided
    if (courseId) {
      scoreWhereClause.courseAssessment.courseId = courseId;
    }

    // Only show current scores if requested
    if (currentOnly) {
      scoreWhereClause.isCurrent = true;
    }

    // Fetch existing scores
    const scores = await prisma.participant_assessment_scores.findMany({
      where: scoreWhereClause,
      include: {
        courseAssessment: {
          include: {
            course: {
              select: {
                id: true,
                title: true,
                cuid: true
              }
            }
          }
        },
        participant: {
          include: {
            participant: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true
              }
            },
            project: {
              select: {
                id: true,
                title: true,
                cuid: true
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
      orderBy: [
        { assessmentDate: 'desc' }
      ]
    });

    // Initialize groupedByAssessment with ALL available assessments
    const groupedByAssessment = {};

    // First, add all available assessments (even those without scores)
    allAssessments.forEach(assessment => {
      groupedByAssessment[assessment.id] = {
        assessment: {
          id: assessment.id,
          title: assessment.title,
          description: assessment.description,
          maxScore: assessment.maxScore,
          passingScore: assessment.passingScore,
          isActive: assessment.isActive,
          hasProjectOverride: assessment.hasProjectOverride || false,
          allowRetakes: assessment.allowRetakes,
          maxAttempts: assessment.maxAttempts,
          scoreStrategy: assessment.scoreStrategy,
          course: assessment.course
        },
        attempts: [],
        currentScore: null,
        statistics: {
          totalAttempts: 0,
          bestScore: 0,
          averageScore: 0,
          latestAttempt: null
        }
      };
    });

    // Then, add the scores to their respective assessments
    scores.forEach(score => {
      const assessmentId = score.courseAssessmentId;

      // Only process if this assessment is in our list
      if (groupedByAssessment[assessmentId]) {
        groupedByAssessment[assessmentId].attempts.push(score);

        if (score.isCurrent) {
          groupedByAssessment[assessmentId].currentScore = score;
        }
      }
    });

    // Calculate statistics for assessments that have attempts
    Object.keys(groupedByAssessment).forEach(assessmentId => {
      const group = groupedByAssessment[assessmentId];
      const attempts = group.attempts;

      if (attempts.length > 0) {
        group.statistics.totalAttempts = attempts.length;
        group.statistics.bestScore = Math.max(...attempts.map(a => a.scorePercentage));
        group.statistics.averageScore = parseFloat(
          (attempts.reduce((sum, a) => sum + a.scorePercentage, 0) / attempts.length).toFixed(2)
        );
        group.statistics.latestAttempt = attempts.reduce((latest, current) =>
          current.attemptNumber > latest.attemptNumber ? current : latest
        );
      }
    });

    res.status(200).json({
      success: true,
      scores: withoutRecorderIds(scores),
      groupedByAssessment: withoutRecorderIds(Object.values(groupedByAssessment)),
      totalScores: scores.length,
      totalAssessments: Object.keys(groupedByAssessment).length // a course can be in two of the project's curriculums
    });
  }
});
