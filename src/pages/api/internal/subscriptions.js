/**
 * Internal API - Get all subscriptions (Owner only)
 * GET /api/internal/subscriptions
 */

import { createHandler } from '../../../lib/api/createHandler';
import { STAYS, number, optional, text } from '../../../lib/api/accepts.js';
import prisma from '../../../lib/prisma';

export default createHandler({
  scope: 'platform',
  accepts: {
    GET: {
      query: {
        search: optional(text('What to look for')),
        status: optional(text('The state')),
        planId: optional(text('The plan')),
        page: optional(number('The page', { min: 1, whole: true }), { empty: STAYS }),
        limit: optional(number('The number of subscriptions on a page', { min: 1, max: 100, whole: true }), { empty: STAYS })
      }
    }
  },
  GET: async (req, res) => {
    // Parse query params
    const {
      search,
      status,
      planId,
      page = 1,
      limit = 25
    } = req.query;

    const skip = (page - 1) * limit;

    // Build where clause
    const where = {};

    if (status) {
      where.status = status;
    }

    if (planId) {
      where.planId = planId;
    }

    // Get subscriptions with organization data
    const [subscriptions, total] = await Promise.all([
      prisma.subscriptions.findMany({
        where,
        include: {
          plan: true,
          organization: {
            select: {
              id: true,
              title: true,
              workos_org_id: true,
              createdAt: true,
              sub_organizations: {
                select: {
                  id: true,
                  _count: {
                    select: {
                      projects: true,
                      users: true,
                      instructors: true
                    }
                  }
                }
              }
            }
          }
        },
        orderBy: {
          createdAt: 'desc'
        },
        skip,
        take: limit
      }),
      prisma.subscriptions.count({ where })
    ]);

    // Filter by search if provided (search on org title)
    let filteredSubscriptions = subscriptions;
    if (search) {
      const searchLower = search.toLowerCase();
      filteredSubscriptions = subscriptions.filter(sub =>
        sub.organization?.title?.toLowerCase().includes(searchLower)
      );
    }

    // Calculate aggregate stats
    const stats = await prisma.subscriptions.groupBy({
      by: ['status', 'planId'],
      _count: true
    });

    // Get plan distribution
    const planCounts = {};
    const statusCounts = {};

    stats.forEach(stat => {
      planCounts[stat.planId] = (planCounts[stat.planId] || 0) + stat._count;
      statusCounts[stat.status] = (statusCounts[stat.status] || 0) + stat._count;
    });

    // Format response with usage stats
    const formattedSubscriptions = filteredSubscriptions.map(sub => {
      // Calculate total usage from sub-orgs
      const totalProjects = sub.organization?.sub_organizations?.reduce(
        (acc, so) => acc + (so._count?.projects || 0), 0
      ) || 0;
      const totalUsers = sub.organization?.sub_organizations?.reduce(
        (acc, so) => acc + (so._count?.users || 0), 0
      ) || 0;
      const totalInstructors = sub.organization?.sub_organizations?.reduce(
        (acc, so) => acc + (so._count?.instructors || 0), 0
      ) || 0;

      return {
        id: sub.id,
        organizationId: sub.organizationId,
        organizationName: sub.organization?.title || 'Unknown',
        workosOrgId: sub.organization?.workos_org_id,
        planId: sub.planId,
        planName: sub.plan?.name || sub.planId,
        status: sub.status,
        stripeCustomerId: sub.stripeCustomerId,
        stripeSubscriptionId: sub.stripeSubscriptionId,
        currentPeriodStart: sub.currentPeriodStart,
        currentPeriodEnd: sub.currentPeriodEnd,
        createdAt: sub.createdAt,
        updatedAt: sub.updatedAt,
        usage: {
          projects: totalProjects,
          users: totalUsers,
          instructors: totalInstructors,
          subOrganizations: sub.organization?.sub_organizations?.length || 0
        }
      };
    });

    return res.status(200).json({
      subscriptions: formattedSubscriptions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      },
      stats: {
        byPlan: planCounts,
        byStatus: statusCounts,
        total
      }
    });

  }
});
