import { WorkOS } from '@workos-inc/node';
import { createHandler } from '../../../../lib/api/createHandler';
import prisma from '../../../../lib/prisma';
import { findMembershipForOrganization, listMemberships } from '../../../../lib/auth/workosMemberships';
import { isDeleted } from '../../../../lib/organization/organizationState.js';
import { isOffByPlatform } from '../../../../lib/users/signInRecord.js';

let workos;
const getWorkOS = () => {
  if (!workos) {
    workos = new WorkOS(process.env.WORKOS_API_KEY);
  }
  return workos;
};

export default createHandler({
  scope: 'admin',
  GET: async (req, res) => {
    const { organizationId, workosOrgId, subOrganizationIds } = req.orgContext;

    const {
      search = '',
      page = '1',
      limit = '25',
      sortBy = 'createdAt',
      sortOrder = 'desc',
      isActive,
      subOrgId,
      role,
      appRole
    } = req.query;

    const pageNum = parseInt(page, 10);
    const limitNum = parseInt(limit, 10);
    const skip = (pageNum - 1) * limitNum;

    // The organization's people: whoever is placed in it, and its members, also one whose membership
    // is off or who works in another organization at the moment
    const conditions = [{ OR: [{ sub_organizationId: { in: subOrganizationIds } }, { organization_memberships: { some: { organizationId } } }] }];

    if (search) {
      conditions.push({
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } }
        ]
      });
    }

    // As in isOnIn: neither the account nor the membership here is off
    const membershipOff = { organization_memberships: { some: { organizationId, status: 'inactive' } } };
    if (isActive === 'true') conditions.push({ isActive: true, NOT: membershipOff });
    else if (isActive !== undefined) conditions.push({ OR: [{ isActive: false }, membershipOff] });

    if (subOrgId) {
      const requestedSubOrgId = parseInt(subOrgId, 10);
      if (subOrganizationIds.includes(requestedSubOrgId)) {
        conditions.push({ sub_organizationId: requestedSubOrgId });
      }
    }
    const where = { AND: conditions };

    const [users, totalCount] = await Promise.all([
      prisma.user.findMany({
        where,
        include: {
          sub_organization: {
            select: { id: true, title: true }
          },
          organization_memberships: {
            where: { organizationId },
            include: {
              organization: {
                select: { id: true, title: true }
              }
            }
          },
          role_assignments: {
            where: {
              organizationId,
              isActive: true
            },
            include: {
              role: {
                select: {
                  id: true,
                  slug: true,
                  name: true,
                  description: true,
                  hierarchyLevel: true
                }
              }
            }
          }
        },
        orderBy: { [sortBy]: sortOrder },
        skip,
        take: limitNum
      }),
      prisma.user.count({ where })
    ]);

    // Who also belongs to another organization. Only that it is so is told, with their locked name
    const elsewhere = new Set((await prisma.organization_memberships.findMany({
      where: { userId: { in: users.map(({ id }) => id) } },
      select: { userId: true, organization: { select: { id: true, deletedAt: true, info: true } } }
    })).filter(({ organization }) => organization.id !== organizationId && !isDeleted(organization)).map(({ userId }) => userId));

    const workosInstance = getWorkOS();
    const usersWithRoles = await Promise.all(
      users.map(async (user) => {
        let workosRole = null;
        let workosStatus = null;
        let lastActiveAt = null;

        if (user.organization_memberships.length > 0) {
          const primaryMembership = user.organization_memberships[0];
          workosRole = primaryMembership.workos_role;
          workosStatus = primaryMembership.status;
        }

        const isPlacedElsewhere = user.sub_organizationId !== null && !subOrganizationIds.includes(user.sub_organizationId);
        const alsoBelongsElsewhere = isPlacedElsewhere || elsewhere.has(user.id);
        if (user.workos_user_id && !isPlacedElsewhere) {
          try {
            // The last sign-in is the account's: of who also belongs elsewhere it isn't asked, it can have been for there
            if (!alsoBelongsElsewhere) {
              const workosUser = await workosInstance.userManagement.getUser(user.workos_user_id);
              lastActiveAt = workosUser.lastSignInAt || null;
            }

            if (!workosRole) {
              const memberships = await listMemberships(workosInstance, user.workos_user_id);
              // Of this organization: a person can be a member of several
              const membership = findMembershipForOrganization(memberships, workosOrgId);
              if (membership) {
                workosRole = membership.role?.slug || 'member';
                workosStatus = membership.status;
              }
            }
          } catch (err) {
          }
        }

        const appRoleAssignment = user.role_assignments?.[0];
        const userAppRole = appRoleAssignment?.role || null;

        return {
          id: user.id,
          workos_user_id: isPlacedElsewhere ? null : user.workos_user_id,
          isLinked: Boolean(user.workos_user_id),
          name: user.name,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          isActive: user.isActive && workosStatus !== 'inactive',
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
          lastActiveAt,
          // Where else they work isn't shown here
          sub_organization: isPlacedElsewhere ? null : user.sub_organization,
          isPlacedElsewhere,
          isNameLocked: alsoBelongsElsewhere,
          isOffByPlatform: isOffByPlatform(user),
          role: workosRole || 'member',
          workosStatus: workosStatus || 'active',
          appRole: userAppRole,
          organizations: user.organization_memberships.map(m => ({
            id: m.organization.id,
            title: m.organization.title,
            role: m.workos_role
          }))
        };
      })
    );

    let filteredUsers = usersWithRoles;
    if (role) {
      filteredUsers = usersWithRoles.filter(
        user => user.role?.toLowerCase() === role.toLowerCase()
      );
    }

    if (appRole) {
      filteredUsers = filteredUsers.filter(
        user => user.appRole?.slug?.toLowerCase() === appRole.toLowerCase()
      );
    }

    return res.status(200).json({
      users: filteredUsers,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: totalCount,
        totalPages: Math.ceil(totalCount / limitNum)
      }
    });
  }
});
