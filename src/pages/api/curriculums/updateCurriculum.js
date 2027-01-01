/**
 * ============================================
 * PUT /api/curriculums/updateCurriculum
 * ============================================
 *
 * Updates an existing curriculum.
 * FIXED: Previously updated any curriculum without org validation.
 *
 * Body:
 * - id (required): Curriculum ID
 * - name (required): Curriculum name
 * - description: Curriculum description
 * - selectedCourses: Array of course IDs, in their order. Not sent: the courses stay as they are
 * - selectedTopicIds: Array of topic IDs. Not sent: the topics stay as they are
 *
 * Response:
 * {
 *   success: true,
 *   curriculum: {...}
 * }
 */

import prisma from '../../../lib/prisma';
import { calculateCourseDurationFromModules } from '../../../utils/durationCalculations';
import { LONG, STAYS, id, listOf, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';
import { readOwnCourseIds, readOwnTopicIds, courseForAnswer } from '../../../lib/learning/ownLists';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: id('The curriculum\'s number'),
        name: text('The name'),
        description: optional(text('The description', { max: LONG })),
        selectedCourses: optional(listOf('The list of courses', id('a course\'s number')), { empty: STAYS }),
        selectedTopicIds: optional(listOf('The list of topics', id('a topic\'s number')), { empty: STAYS }),
      },
    },
  },
  PUT: async (req, res) => {
    const { orgContext } = req;

    const { id: curriculumId, name, description, selectedCourses, selectedTopicIds } = req.body;

    // Verify curriculum ownership
    const curriculumOwnership = await scopedFindUnique(orgContext, 'curriculums', {
      where: { id: curriculumId }
    });

    if (!curriculumOwnership) {
      throw new NotFoundError('Curriculum not found');
    }

    // Every course and topic must be the organisation's own, before anything is changed
    const ownIds = subOrgIdsOf(orgContext);
    const linkedCourses = await prisma.curriculum_courses.findMany({ where: { curriculumId }, select: { courseId: true } });
    // An empty list doesn't take the last courses away. Where there are none it says so, and the rest is saved
    if (selectedCourses?.length === 0 && linkedCourses.length > 0) {
      throw new ValidationError('Choose at least one course');
    }
    const courseIds = selectedCourses && await readOwnCourseIds(prisma, ownIds, selectedCourses, linkedCourses.map((link) => link.courseId));
    const topicIds = selectedTopicIds && await readOwnTopicIds(prisma, ownIds, selectedTopicIds);

    // Basic info, course links and topic links change together: if a step
    // fails, the curriculum keeps its old links
    await prisma.$transaction(async (tx) => {
      await tx.curriculums.update({
        where: { id: curriculumId },
        data: {
          title: name,
          description,
          updatedAt: new Date()
        }
      });

      // Replace the course relationships if provided
      if (courseIds !== undefined) {
        await tx.curriculum_courses.deleteMany({
          where: { curriculumId }
        });
        // One statement per list, in the list's order, so a long list stays
        // well inside the transaction's time limit
        if (courseIds.length > 0) {
          await tx.curriculum_courses.createMany({
            data: courseIds.map((courseId) => ({ curriculumId, courseId }))
          });
        }
      }

      // Replace the topic relationships if provided
      if (topicIds !== undefined) {
        await tx.curriculum_topics.deleteMany({
          where: { curriculumId }
        });
        if (topicIds.length > 0) {
          await tx.curriculum_topics.createMany({
            data: topicIds.map((topicId) => ({ curriculumId, topicId }))
          });
        }
      }
    });

    // Fetch the complete updated curriculum with courses
    const fullCurriculum = await prisma.curriculums.findUnique({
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
                courseStatus: true,
                sub_organizationId: true,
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
        curriculum_topics: {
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
      }
    });

    // A kept course of another organisation is answered by its id only
    const courses = fullCurriculum.curriculum_courses.map((cc) => courseForAnswer(cc.course, ownIds));

    const formattedCurriculum = {
      ...fullCurriculum,
      curriculum_courses: fullCurriculum.curriculum_courses.map((cc, i) => ({ ...cc, course: courses[i] })),
      courses,
      topics: fullCurriculum.curriculum_topics.map(ct => ct.topic),
      topicCount: fullCurriculum.curriculum_topics.length,
      courseCount: fullCurriculum.curriculum_courses.length,
      totalDuration: courses.reduce((sum, course) => {
        return sum + calculateCourseDurationFromModules(course.modules);
      }, 0)
    };

    res.status(200).json({
      success: true,
      message: 'Curriculum updated successfully',
      curriculum: formattedCurriculum
    });
  }
});
