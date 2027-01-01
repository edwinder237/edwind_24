import prisma from '../../../../lib/prisma';
import { createHandler } from '../../../../lib/api/createHandler';
import { day, id, number, optional, text } from '../../../../lib/api/accepts.js';
import { NotFoundError } from '../../../../lib/errors/index.js';
import { subOrgIdsOf } from '../../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: {
    GET: {
      query: {
        courseId: id('The course\'s number'),
        entityType: optional(text('The kind of record', { max: 50 })),
        actionType: optional(text('The kind of change', { max: 50 })),
        // The screen asks again at every digit that is typed, so also for the year 0002
        startDate: optional(day('The first day', { anyYear: true })),
        endDate: optional(day('The last day', { anyYear: true })),
        limit: optional(number('The number of changes', { min: 1, max: 100, whole: true }), { empty: 20 }),
        offset: optional(number('The number of changes to skip', { min: 0, whole: true }), { empty: 0 }),
      },
    },
  },
  GET: async (req, res) => {
    const { courseId, entityType, actionType, startDate, endDate, limit = 20, offset = 0 } = req.query;

    // Get course info: the organisation's own course only
    const ownIds = subOrgIdsOf(req.orgContext);
    const course = ownIds.length === 0 ? null : await prisma.courses.findFirst({
      where: { id: courseId, sub_organizationId: { in: ownIds } },
      select: {
        id: true,
        title: true,
        version: true,
      },
    });

    if (!course) throw new NotFoundError('Course not found');

    // Build filter conditions
    // A day, so the last one until its end
    if (endDate) endDate.setHours(23, 59, 59, 999);
    const where = {
      courseId,
      ...(entityType && { entityType }),
      ...(actionType && { actionType }),
      ...((startDate || endDate) && { changedAt: { ...(startDate && { gte: startDate }), ...(endDate && { lte: endDate }) } }),
    };

    // Get total count for pagination
    const total = await prisma.course_audit_logs.count({
      where,
    });

    // Fetch audit logs
    const history = await prisma.course_audit_logs.findMany({
      where,
      orderBy: { changedAt: 'desc' },
      take: limit,
      skip: offset,
    });

    return res.status(200).json({
      success: true,
      course,
      // The name is shown; the account id of who made the change stays on the server
      history: history.map(({ changedBy, ...entry }) => entry),
      pagination: {
        total,
        limit,
        offset,
        hasMore: offset + history.length < total,
      },
    });
  }
});
