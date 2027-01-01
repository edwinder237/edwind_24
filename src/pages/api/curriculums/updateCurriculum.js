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
 * - selectedCourses (required): Array of course IDs
 *
 * Response:
 * {
 *   success: true,
 *   curriculum: {...}
 * }
 */

import prisma from '../../../lib/prisma';
import { calculateCourseDurationFromModules } from '../../../utils/durationCalculations';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import { readOwnCourseIds, readOwnTopicIds, courseForAnswer } from '../../../lib/learning/ownLists';
import { textToSave } from '../../../lib/api/partialUpdate.js';

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const { orgContext } = req;

    const { id, name, description, difficulty, estimatedDuration, selectedCourses, selectedTopicIds } = req.body || {};

    if (!id || !name || !selectedCourses || selectedCourses.length === 0) {
      throw new ValidationError('ID, name and at least one course are required');
    }

    const curriculumId = readId(id, 'curriculum');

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
    const courseIds = await readOwnCourseIds(prisma, ownIds, selectedCourses, linkedCourses.map((link) => link.courseId));
    const topicIds = selectedTopicIds !== undefined && selectedTopicIds !== null
      ? await readOwnTopicIds(prisma, ownIds, selectedTopicIds)
      : undefined;

    // Basic info, course links and topic links change together: if a step
    // fails, the curriculum keeps its old links
    await prisma.$transaction(async (tx) => {
      await tx.curriculums.update({
        where: { id: curriculumId },
        data: {
          title: name,
          description: textToSave(description),
          updatedAt: new Date()
        }
      });

      // Replace the course relationships
      await tx.curriculum_courses.deleteMany({
        where: { curriculumId }
      });
      // One statement per list, in the list's order, so a long list stays
      // well inside the transaction's time limit
      await tx.curriculum_courses.createMany({
        data: courseIds.map((courseId) => ({ curriculumId, courseId }))
      });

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
      difficulty,
      estimatedDuration: parseInt(estimatedDuration) || null,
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