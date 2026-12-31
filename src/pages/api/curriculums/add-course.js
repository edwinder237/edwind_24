/**
 * ============================================
 * POST /api/curriculums/add-course
 * ============================================
 *
 * Adds a course to a curriculum.
 * FIXED: Previously accepted any curriculumId/courseId without validation.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { orgContext } = req;

    const curriculumId = requireId(req.body.curriculumId, 'The curriculum\'s number');
    const courseId = requireId(req.body.courseId, 'The course\'s number');

    // Verify curriculum ownership
    const curriculum = await scopedFindUnique(orgContext, 'curriculums', {
      where: { id: curriculumId }
    });

    if (!curriculum) {
      throw new NotFoundError('Curriculum not found');
    }

    // Verify course belongs to same organization
    const course = await scopedFindUnique(orgContext, 'courses', {
      where: { id: courseId }
    });

    if (!course) {
      throw new NotFoundError('Course not found');
    }

    // Check if relationship already exists
    const existingRelation = await prisma.curriculum_courses.findFirst({
      where: {
        curriculumId,
        courseId
      }
    });

    if (existingRelation) {
      throw new ValidationError('Course is already assigned to this curriculum');
    }

    // Create the relationship
    const curriculumCourse = await prisma.curriculum_courses.create({
      data: {
        curriculumId,
        courseId
      },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            summary: true,
            level: true,
            courseCategory: true,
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
    });

    res.status(201).json({
      success: true,
      message: 'Course added to curriculum successfully',
      curriculumCourse
    });
  }
});