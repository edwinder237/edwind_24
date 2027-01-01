/**
 * ============================================
 * POST /api/curriculums/fetchSingle
 * ============================================
 *
 * Returns detailed curriculum data with all relations.
 * FIXED: Previously leaked curriculum data across organizations.
 *
 * Body:
 * - curriculumId (required): Curriculum ID to fetch
 *
 * Response:
 * {
 *   success: true,
 *   curriculum: {...}
 * }
 */

import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { curriculumId: id('The curriculum\'s number') } } },
  POST: async (req, res) => {
    const { curriculumId } = req.body;

    // The curriculum must be the caller's organization's
    const curriculum = await req.db.curriculums.findUnique({
      where: { id: curriculumId },
      include: {
        curriculum_courses: {
          include: {
            course: {
              select: {
                id: true,
                title: true,
                summary: true,
                level: true,
                courseCategory: true,
                CourseType: true,
                deliveryMethod: true,
                code: true,
                rating: true,
                backgroundImg: true,
                isActive: true,
                course_participant_roles: {
                  include: {
                    role: {
                      select: {
                        id: true,
                        title: true
                      }
                    }
                  }
                },
                modules: {
                  select: {
                    id: true,
                    title: true,
                    duration: true,
                    customDuration: true,
                    moduleOrder: true,
                    activities: {
                      select: {
                        id: true,
                        title: true,
                        duration: true,
                        activityType: true,
                        ActivityOrder: true
                      },
                      orderBy: {
                        ActivityOrder: 'asc'
                      }
                    },
                    module_objectives: {
                      select: {
                        id: true,
                        objective: true,
                        objectiveOrder: true
                      },
                      orderBy: {
                        objectiveOrder: 'asc'
                      }
                    }
                  },
                  orderBy: {
                    moduleOrder: 'asc'
                  }
                }
              }
            }
          },
          orderBy: {
            id: 'asc'
          }
        },
        supportActivities: {
          where: {
            isActive: true
          },
          orderBy: [
            { activityType: 'asc' },
            { title: 'asc' }
          ]
        },
        project_curriculums: {
          include: {
            project: {
              select: {
                id: true,
                title: true,
                projectStatus: true
              }
            }
          }
        },
        curriculum_topics: {
          include: {
            topic: {
              select: {
                id: true,
                title: true,
                description: true,
                color: true,
                icon: true,
                isActive: true
              }
            }
          }
        }
      }
    });

    if (!curriculum) {
      throw new NotFoundError('Curriculum not found');
    }

    // Calculate some statistics
    const courseCount = curriculum.curriculum_courses?.length || 0;
    const supportActivitiesCount = curriculum.supportActivities?.length || 0;
    const projectCount = curriculum.project_curriculums?.length || 0;
    const topicCount = curriculum.curriculum_topics?.length || 0;

    // Calculate total estimated duration from support activities
    const totalSupportDuration = curriculum.supportActivities?.reduce((total, activity) => {
      return total + (activity.duration || 0);
    }, 0) || 0;

    res.status(200).json({
      success: true,
      curriculum: {
        ...curriculum,
        statistics: {
          courseCount,
          supportActivitiesCount,
          projectCount,
          topicCount,
          totalSupportDuration
        }
      }
    });
  }
});
