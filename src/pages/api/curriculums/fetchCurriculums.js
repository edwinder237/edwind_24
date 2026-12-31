/**
 * ============================================
 * GET /api/curriculums/fetchCurriculums
 * ============================================
 *
 * Returns all curriculums for the current organization.
 * Uses org scoping to filter by sub-organization.
 *
 * Response:
 * [
 *   {
 *     id: number,
 *     title: string,
 *     curriculum_courses: [...],
 *     supportActivities: [...],
 *     project_curriculums: [...]
 *   }
 * ]
 */

import { calculateCourseDurationFromModules } from '../../../utils/durationCalculations';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindMany } from '../../../lib/prisma/scopedQueries.js';
import { ownContent } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { orgContext } = req;
    const own = ownContent(orgContext.subOrganizationIds);

    // Fetch curriculums filtered by organization's sub-organizations
    const curriculums = await scopedFindMany(orgContext, 'curriculums', {
      include: {
        curriculum_courses: {
          where: { course: own },
          include: {
            course: {
              select: {
                id: true,
                title: true,
                summary: true,
                level: true,
                courseStatus: true,
                modules: {
                  include: {
                    activities: {
                      select: {
                        duration: true
                      }
                    }
                  }
                }
              }
            }
          }
        },
        supportActivities: {
          where: {
            isActive: true
          },
          select: {
            id: true,
            title: true,
            activityType: true,
            duration: true
          }
        },
        project_curriculums: {
          where: { project: own },
          select: {
            id: true,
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
          where: { topic: own },
          include: {
            topic: {
              select: {
                id: true,
                title: true,
                color: true,
                icon: true
              }
            }
          }
        }
      },
      orderBy: [
        { isDefault: 'desc' },
        { createdAt: 'desc' }
      ]
    });

    const formattedCurriculums = curriculums.map(curriculum => ({
      ...curriculum,
      courses: curriculum.curriculum_courses.map(cc => ({
        ...cc.course,
        calculatedDuration: calculateCourseDurationFromModules(cc.course.modules)
      })),
      topics: curriculum.curriculum_topics.map(ct => ct.topic),
      topicCount: curriculum.curriculum_topics.length,
      courseCount: curriculum.curriculum_courses.length,
      supportActivitiesCount: curriculum.supportActivities.length,
      projectCount: curriculum.project_curriculums.length,
      totalDuration: curriculum.curriculum_courses.reduce((sum, cc) => {
        return sum + calculateCourseDurationFromModules(cc.course.modules);
      }, 0),
      totalSupportDuration: curriculum.supportActivities.reduce((sum, activity) => {
        return sum + (activity.duration || 0);
      }, 0)
    }));

    res.status(200).json(formattedCurriculums);
  }
});