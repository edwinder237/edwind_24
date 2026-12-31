/**
 * ============================================
 * POST /api/projects/fetchEnrolleCourseProgress
 * ============================================
 *
 * Fetches enrollees who have not completed a specific course.
 * FIXED: Previously accepted any courseId without validation.
 */

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { readSubOrganizationIds, toRecordId } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { orgContext } = req;
    const courseId = toRecordId(req.body.courseId);

    if (!courseId) {
      throw new ValidationError('Course ID is required');
    }

    try {
    // Verify course ownership
    const course = await scopedFindUnique(orgContext, 'courses', {
      where: { id: courseId }
    });

    if (!course) {
      throw new NotFoundError('Course not found');
    }

    // Fetch enrolled but not completed progress, of the organization's own projects
    const ids = readSubOrganizationIds(orgContext);
    const enrolledNotCompleted = await prisma.courses_enrollee_progress.findMany({
      where: {
        courseId: courseId,
        completed: false,
        enrollee: { project: { sub_organizationId: { in: ids } } }
      },
      select: {
        enrollee: {
          select: {
            participant: {
              select: {
                firstName: true,
                lastName: true,
                email: true,
                notes: true,
                roleId: true,
                sub_organization: true
              }
            }
          }
        }
      }
    });

    const enrollees = projectAnswer(enrolledNotCompleted, ids).map(i => i.enrollee.participant);

    res.status(200).json(enrollees);
    } catch (error) {
      logFailure('Error fetching course progress:', error, req);
      throw error;
    }
  }
});
