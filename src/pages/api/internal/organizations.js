/**
 * Internal API - Get all organizations (Owner only)
 * GET /api/internal/organizations
 */

import { createHandler } from '../../../lib/api/createHandler';
import { STAYS, number, oneOf, optional, text, yesNo } from '../../../lib/api/accepts.js';
import prisma from '../../../lib/prisma';
import { countBillingStates } from '../../../lib/billing/billingCounts.js';
import { countRoles } from '../../../lib/users/roleCounts.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { holds } from '../../../lib/prisma/typedText.js';
import { signInService } from '../../../lib/auth/signInService.js';

/** A count is made only when asked. The list is still shown when it fails: the count is then null */
const countIf = (wanted, count, what, req) =>
  wanted
    ? count(prisma).catch((error) => {
      logFailure(`Counting ${what} failed:`, error, req);
      return null;
    })
    : undefined;

/** What the database sorts by, and what is counted first and sorts only the page that is shown */
const DB_SORTED = ['title', 'status', 'createdAt'];
const PAGE_SORTED = ['plan', 'subOrganizations', 'members', 'projects', 'courses', 'lastActiveAt'];

export default createHandler({
  scope: 'platform',
  accepts: {
    GET: {
      query: {
        search: optional(text('What to look for')),
        page: optional(number('The page', { min: 1, whole: true }), { empty: STAYS }),
        limit: optional(number('The number of organizations on a page', { min: 1, max: 100, whole: true }), { empty: STAYS }),
        sortBy: optional(oneOf('What to sort by', [...DB_SORTED, ...PAGE_SORTED]), { empty: STAYS }),
        sortOrder: optional(oneOf('The order', ['asc', 'desc']), { empty: STAYS }),
        countRoles: optional(yesNo('Whether to count the people per role')),
        countBilling: optional(yesNo('Whether to count the billing states'))
      }
    }
  },
  GET: async (req, res) => {
    // Parse query params
    const {
      search,
      page = 1,
      limit = 25,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      countRoles: rolesWanted,
      countBilling: billingWanted
    } = req.query;

    const skip = (page - 1) * limit;
    const useDbSort = DB_SORTED.includes(sortBy);
    const clientSortField = !useDbSort ? sortBy : null;

    // Build where clause
    const where = {};

    if (search) {
      where.title = holds(search);
    }

    // Get organizations with related data
    const [organizations, total] = await Promise.all([
      prisma.organizations.findMany({
        where,
        include: {
          subscription: {
            include: {
              plan: true
            }
          },
          sub_organizations: {
            select: {
              id: true,
              title: true,
              _count: {
                select: {
                  projects: true,
                  users: true,
                  instructors: true,
                  courses: true
                }
              }
            }
          },
          _count: {
            select: {
              organization_memberships: true
            }
          }
        },
        orderBy: useDbSort ? { [sortBy]: sortOrder } : { createdAt: 'desc' },
        skip,
        take: limit
      }),
      prisma.organizations.count({ where })
    ]);

    // Get last active dates from WorkOS for each org's members
    const orgLastActive = {};
    await Promise.all(
      organizations.map(async (org) => {
        try {
          const memberships = await prisma.organization_memberships.findMany({
            where: { organizationId: org.id },
            select: { userId: true }
          });

          if (memberships.length === 0) {
            orgLastActive[org.id] = null;
            return;
          }

          // Get WorkOS user IDs for these members
          const memberUsers = await prisma.user.findMany({
            where: { id: { in: memberships.map(m => m.userId) } },
            select: { workos_user_id: true }
          });

          const workosUserIds = memberUsers
            .map(u => u.workos_user_id)
            .filter(Boolean);

          if (workosUserIds.length === 0) {
            orgLastActive[org.id] = null;
            return;
          }

          // Check each user's lastActiveAt in WorkOS
          const lastActiveDates = await Promise.all(
            workosUserIds.map(async (wuid) => {
              try {
                const wUser = await signInService().userManagement.getUser(wuid);
                return wUser.lastSignInAt || null;
              } catch {
                return null;
              }
            })
          );

          // Get the most recent date
          const validDates = lastActiveDates.filter(Boolean);
          if (validDates.length > 0) {
            orgLastActive[org.id] = validDates.sort((a, b) => new Date(b) - new Date(a))[0];
          } else {
            orgLastActive[org.id] = null;
          }
        } catch {
          orgLastActive[org.id] = null;
        }
      })
    );

    // Format response
    const formattedOrganizations = organizations.map(org => {
      // Aggregate sub-org stats
      const totalProjects = org.sub_organizations.reduce(
        (acc, so) => acc + (so._count?.projects || 0), 0
      );
      const totalUsers = org.sub_organizations.reduce(
        (acc, so) => acc + (so._count?.users || 0), 0
      );
      const totalInstructors = org.sub_organizations.reduce(
        (acc, so) => acc + (so._count?.instructors || 0), 0
      );
      const totalCourses = org.sub_organizations.reduce(
        (acc, so) => acc + (so._count?.courses || 0), 0
      );

      return {
        id: org.id,
        title: org.title,
        description: org.description,
        workosOrgId: org.workos_org_id,
        status: org.status,
        isDeletionStarted: Boolean(org.info?.deletionStartedAt),
        type: org.type,
        logoUrl: org.logo_url,
        createdAt: org.createdAt,
        lastActiveAt: orgLastActive[org.id] || null,
        subscription: org.subscription ? {
          planId: org.subscription.planId,
          planName: org.subscription.plan?.name,
          status: org.subscription.status
        } : null,
        stats: {
          subOrganizations: org.sub_organizations.length,
          members: org._count.organization_memberships,
          projects: totalProjects,
          users: totalUsers,
          instructors: totalInstructors,
          courses: totalCourses
        }
      };
    });

    // Client-side sort for computed fields
    if (clientSortField) {
      const sortAccessors = {
        plan: (o) => o.subscription?.planName || '',
        subOrganizations: (o) => o.stats?.subOrganizations || 0,
        members: (o) => o.stats?.members || 0,
        projects: (o) => o.stats?.projects || 0,
        courses: (o) => o.stats?.courses || 0,
        lastActiveAt: (o) => o.lastActiveAt ? new Date(o.lastActiveAt).getTime() : 0
      };
      const accessor = sortAccessors[clientSortField];
      if (accessor) {
        formattedOrganizations.sort((a, b) => {
          const aVal = accessor(a);
          const bVal = accessor(b);
          if (typeof aVal === 'string') {
            return sortOrder === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
          }
          return sortOrder === 'asc' ? aVal - bVal : bVal - aVal;
        });
      }
    }

    // Calculate aggregate stats
    const [totalOrgs, activeSubscriptions, deactivatedOrgs, roles, billing] = await Promise.all([
      prisma.organizations.count(),
      prisma.subscriptions.count({ where: { status: 'active' } }),
      prisma.organizations.count({ where: { status: 'inactive' } }),
      countIf(rolesWanted, countRoles, 'the people per role', req),
      countIf(billingWanted, countBillingStates, 'the organizations per billing state', req)
    ]);

    return res.status(200).json({
      organizations: formattedOrganizations,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      },
      stats: {
        totalOrganizations: totalOrgs,
        activeSubscriptions,
        deactivatedOrganizations: deactivatedOrgs
      },
      // Over every organization, whatever the list shows. Null when it could not be counted, absent when not asked
      roles,
      billing
    });

  }
});
