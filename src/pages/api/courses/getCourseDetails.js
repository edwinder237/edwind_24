/**
 * ============================================
 * GET /api/courses/getCourseDetails
 * ============================================
 *
 * Returns course details for the specified course ID.
 * FIXED: Now uses org scoping to prevent cross-org data leaks.
 */

import { id as idKind } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { id: idKind('The course\'s number') } } },
  GET: async (req, res) => {
    const { id } = req.query;

    const course = await req.db.courses.findUnique({
      where: { id },
      include: {
        modules: true,
        events: true,
        curriculum_courses: {
          include: {
            currculum: {
              select: {
                id: true,
                title: true
              }
            }
          }
        }
      }
    });

    if (!course) {
      throw new NotFoundError('Course not found');
    }

    res.status(200).json({
      success: true,
      course: course
    });
  }
});
