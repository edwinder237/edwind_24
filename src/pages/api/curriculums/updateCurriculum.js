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
import { scopedFindUnique, scopedUpdate } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import { readOwnCourseIds, readOwnTopicIds } from '../../../lib/learning/ownLists';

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

    // Update curriculum basic info with org scoping
    const updatedCurriculum = await scopedUpdate(orgContext, 'curriculums', {
      where: { id: curriculumId },
      data: {
        title: name,
        description: description || null,
        updatedAt: new Date()
      }
    });

    // Delete existing course relationships
    await prisma.curriculum_courses.deleteMany({
      where: { curriculumId }
    });

    // Create new course relationships
    const curriculumCourses = await Promise.all(
      courseIds.map(courseId =>
        prisma.curriculum_courses.create({
          data: {
            curriculumId,
            courseId
          }
        })
      )
    );

    // Update topic relationships if provided
    if (topicIds !== undefined) {
      await prisma.curriculum_topics.deleteMany({
        where: { curriculumId }
      });

      if (topicIds.length > 0) {
        await Promise.all(
          topicIds.map(topicId =>
            prisma.curriculum_topics.create({
              data: {
                curriculumId,
                topicId
              }
            })
          )
        );
      }
    }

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

    const formattedCurriculum = {
      ...fullCurriculum,
      difficulty,
      estimatedDuration: parseInt(estimatedDuration) || null,
      courses: fullCurriculum.curriculum_courses.map(cc => cc.course),
      topics: fullCurriculum.curriculum_topics.map(ct => ct.topic),
      topicCount: fullCurriculum.curriculum_topics.length,
      courseCount: fullCurriculum.curriculum_courses.length,
      totalDuration: fullCurriculum.curriculum_courses.reduce((sum, cc) => {
        return sum + calculateCourseDurationFromModules(cc.course.modules);
      }, 0)
    };

    res.status(200).json({
      success: true,
      message: 'Curriculum updated successfully',
      curriculum: formattedCurriculum
    });
  }
});