/**
 * Internal API - Usage Logs (Owner only)
 *
 * GET /api/internal/usage/logs
 * Query parameters:
 *   - page: Page number (default: 1)
 *   - limit: Records per page (default: 50, max: 100)
 *   - startDate: ISO date string
 *   - endDate: ISO date string
 *   - provider: Filter by provider
 *   - organizationId: Filter by organization
 *   - success: Filter by success status (true/false)
 */

import { createHandler } from '../../../../lib/api/createHandler';
import { STAYS, day, number, optional, text, yesNo } from '../../../../lib/api/accepts.js';
import prisma from '../../../../lib/prisma';
import { onlyUsage } from '../../../../lib/usage/limitRows.js';

export default createHandler({
  scope: 'platform',
  accepts: {
    GET: {
      query: {
        page: optional(number('The page', { min: 1, whole: true }), { empty: STAYS }),
        limit: optional(number('The number of records on a page', { min: 1, max: 100, whole: true }), { empty: STAYS }),
        startDate: optional(day('The first day', { anyYear: true })),
        endDate: optional(day('The last day', { anyYear: true })),
        provider: optional(text('The provider')),
        organizationId: optional(text('The organization\'s number')),
        success: optional(yesNo('Whether it worked'), { empty: STAYS })
      }
    }
  },
  GET: async (req, res) => {
    // Parse query parameters
    const {
      page = 1,
      limit = 50,
      startDate,
      endDate,
      provider,
      organizationId,
      success
    } = req.query;

    const skip = (page - 1) * limit;

    // Build where clause
    const where = { provider: onlyUsage(provider) };

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = startDate;
      if (endDate) where.createdAt.lte = endDate;
    }

    if (organizationId) where.organizationId = organizationId;
    if (success !== undefined) where.success = success;

    // Run queries in parallel
    const [logs, totalCount] = await Promise.all([
      prisma.usage_logs.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      }),
      prisma.usage_logs.count({ where })
    ]);

    // Fetch organization names for logs with organizationId
    const orgIds = [...new Set(logs.map((l) => l.organizationId).filter(Boolean))];
    const organizations =
      orgIds.length > 0
        ? await prisma.organizations.findMany({
            where: { id: { in: orgIds } },
            select: { id: true, title: true }
          })
        : [];
    const orgMap = new Map(organizations.map((o) => [o.id, o.title]));

    // Enrich logs with organization names
    const enrichedLogs = logs.map((log) => ({
      ...log,
      organizationName: log.organizationId ? orgMap.get(log.organizationId) || null : null
    }));

    const totalPages = Math.ceil(totalCount / limit);

    return res.status(200).json({
      logs: enrichedLogs,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages,
        hasMore: page < totalPages
      }
    });
  }
});
