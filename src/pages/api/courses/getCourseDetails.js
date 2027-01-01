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
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { id: idKind('The course\'s number') } } },
  GET: async (req, res) => {
    const { orgContext } = req;
    const { id } = req.query;
    const own = { sub_organizationId: { in: readSubOrganizationIds(orgContext) } };

    // Fetch course with org scoping - returns null if not found or not in org
    const course = await scopedFindUnique(orgContext, 'courses', {
      where: { id },
      include: {
        modules: true,
        events: { where: { project: own } },
        curriculum_courses: {
          where: { currculum: own },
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
