import prisma from '../../../../lib/prisma';
import { createHandler } from '../../../../lib/api/createHandler';
import { toId } from '../../../../lib/calendar/eventLinks.js';
import { subOrgIdsOf } from '../../../../lib/learning/ownLearning';

const MAX_LIMIT = 100;

// A filter from the query: one plain text, or none
const textFilter = (value) => (typeof value === 'string' && value.length > 0 && value.length <= 50 ? value : undefined);

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { courseId } = req.query;
    const {
      entityType,
      actionType,
      startDate,
      endDate,
      limit = '20',
      offset = '0',
    } = req.query;

    const parsedCourseId = toId(courseId);
    const parsedLimit = Math.min(Math.max(toId(limit) ?? 20, 1), MAX_LIMIT);
    const parsedOffset = toId(offset) ?? 0;

    if (parsedCourseId === null) {
      return res.status(400).json({
        success: false,
        message: 'Invalid course ID',
      });
    }

    // Get course info: the organisation's own course only
    const ownIds = subOrgIdsOf(req.orgContext);
    const course = ownIds.length === 0 ? null : await prisma.courses.findFirst({
      where: { id: parsedCourseId, sub_organizationId: { in: ownIds } },
      select: {
        id: true,
        title: true,
        version: true,
      },
    });

    if (!course) {
      return res.status(404).json({
        success: false,
        message: 'Course not found',
      });
    }

    // Build filter conditions
    const whereConditions = {
      courseId: parsedCourseId,
    };

    if (textFilter(entityType)) {
      whereConditions.entityType = entityType;
    }

    if (textFilter(actionType)) {
      whereConditions.actionType = actionType;
    }

    const start = textFilter(startDate) ? new Date(startDate) : null;
    const end = textFilter(endDate) ? new Date(endDate) : null;
    if ((start && !isNaN(start)) || (end && !isNaN(end))) {
      whereConditions.changedAt = {};
      if (start && !isNaN(start)) {
        whereConditions.changedAt.gte = start;
      }
      if (end && !isNaN(end)) {
        // Set to end of day
        end.setHours(23, 59, 59, 999);
        whereConditions.changedAt.lte = end;
      }
    }

    // Get total count for pagination
    const total = await prisma.course_audit_logs.count({
      where: whereConditions,
    });

    // Fetch audit logs
    const history = await prisma.course_audit_logs.findMany({
      where: whereConditions,
      orderBy: { changedAt: 'desc' },
      take: parsedLimit,
      skip: parsedOffset,
    });

    return res.status(200).json({
      success: true,
      course,
      // The name is shown; the account id of who made the change stays on the server
      history: history.map(({ changedBy, ...entry }) => entry),
      pagination: {
        total,
        limit: parsedLimit,
        offset: parsedOffset,
        hasMore: parsedOffset + history.length < total,
      },
    });
  }
});
