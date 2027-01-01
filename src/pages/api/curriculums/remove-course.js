/**
 * ============================================
 * DELETE /api/curriculums/remove-course
 * ============================================
 *
 * Removes a course from a curriculum.
 * FIXED: Previously accepted any curriculumId/courseId without validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { body: { curriculumId: id('The curriculum\'s number'), courseId: id('The course\'s number') } } },
  DELETE: async (req, res) => {
    const { curriculumId, courseId } = req.body;

    // Verify curriculum ownership
    const curriculum = await req.db.curriculums.findUnique({ where: { id: curriculumId }, select: { id: true } });

    if (!curriculum) {
      throw new NotFoundError('Curriculum not found');
    }

    // Check if relationship exists
    const existingRelation = await req.db.curriculum_courses.findFirst({
      where: {
        curriculumId,
        courseId
      }
    });

    if (!existingRelation) {
      throw new NotFoundError('Course is not assigned to this curriculum');
    }

    // Remove the relationship
    await req.db.curriculum_courses.delete({
      where: {
        id: existingRelation.id
      }
    });

    res.status(200).json({
      success: true,
      message: 'Course removed from curriculum successfully'
    });
  }
});
