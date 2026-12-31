/**
 * ============================================
 * GET /api/courses/fetchCourses
 * ============================================
 *
 * Returns all active courses for the current organization.
 * FIXED: Previously leaked ALL courses across ALL organizations.
 *
 * Response:
 * [
 *   {
 *     id: number,
 *     name: string,
 *     course_instructors: [...],
 *     modules: [...]
 *   }
 * ]
 */

import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindMany } from '../../../lib/prisma/scopedQueries.js';

/*
 * What the list's screens read (the courses table, the course page's settings form, the
 * curriculum course pickers): every course field, as the table's CSV download writes each one;
 * of a module its title and duration, in order, and its activities' durations (the table's count,
 * first titles and total duration); of an instructor link only that it is there (the CSV shows
 * one entry per link). Modules, activities and instructors are loaded by their own routes where
 * a page shows them.
 */
export const COURSE_LIST_RELATIONS = Object.freeze({
  course_instructors: { select: { id: true } },
  modules: {
    orderBy: { moduleOrder: 'asc' },
    select: {
      title: true,
      duration: true,
      activities: { orderBy: { ActivityOrder: 'asc' }, select: { duration: true } }
    }
  }
});

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { orgContext } = req;

    // Fetch courses filtered by organization's sub-organizations
    const courses = await scopedFindMany(orgContext, 'courses', {
      where: {
        isActive: true
      },
      include: COURSE_LIST_RELATIONS
    });

    return res.status(200).json(courses);
  }
});
