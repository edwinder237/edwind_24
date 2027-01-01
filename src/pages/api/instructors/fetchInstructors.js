/**
 * ============================================
 * GET /api/instructors/fetchInstructors
 * ============================================
 *
 * Returns all instructors for the current organization.
 * FIXED: Previously leaked instructor data across organizations.
 *
 * Query Params:
 * - instructorType (optional): Filter by instructor type
 * - status (optional): Filter by status
 *
 * Response:
 * [
 *   {
 *     id: number,
 *     firstName: string,
 *     lastName: string,
 *     email: string,
 *     ...
 *   }
 * ]
 */

import { optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { instructorType: optional(text('The type of instructor')), status: optional(text('The status')) } } },
  GET: async (req, res) => {
    const { instructorType, status } = req.query;

    // Build where clause with optional filters
    const whereClause = {};

    if (instructorType) {
      whereClause.instructorType = instructorType;
    }

    if (status) {
      whereClause.status = status;
    }

    const instructors = await req.db.instructors.findMany({
      where: whereClause,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        bio: true,
        expertise: true,
        instructorType: true,
        status: true,
        profileImage: true,
        qualifications: true,
        hourlyRate: true,
        availability: true,
        sub_organizationId: true,
        createdAt: true,
        updatedAt: true,
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        },
        _count: {
          select: {
            project_instructors: true,
            course_instructors: true
          }
        }
      },
      orderBy: {
        firstName: 'asc'
      }
    });

    // Transform the response to include counts
    const instructorsWithCount = instructors.map(instructor => ({
      ...instructor,
      projectCount: instructor._count?.project_instructors || 0,
      courseCount: instructor._count?.course_instructors || 0
    }));

    res.status(200).json(instructorsWithCount);
  }
});
