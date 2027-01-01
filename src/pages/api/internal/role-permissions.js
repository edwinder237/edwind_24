import { createHandler } from '../../../lib/api/createHandler';
import { id, listOf, optional, recordOf, yesNo } from '../../../lib/api/accepts.js';
import prisma from '../../../lib/prisma';

/**
 * GET /api/internal/role-permissions
 *   ?roleId=<id>  — returns permissions for a specific role, grouped by category
 *   (no roleId)   — returns all roles with their permission counts
 *
 * PUT /api/internal/role-permissions
 *   Body: { roleId, permissionId, isEnabled }          — toggle one permission
 *   Body: { roleId, updates: [{ permissionId, isEnabled }] } — bulk update
 */
export default createHandler({
  scope: 'platform',
  accepts: {
    GET: { query: { roleId: optional(id('The role\'s number')) } },
    PUT: {
      body: {
        roleId: id('The role\'s number'),
        permissionId: optional(id('The permission\'s number')),
        isEnabled: optional(yesNo('Whether it is allowed')),
        updates: optional(listOf('The list of permissions', recordOf('a permission', { permissionId: id('The permission\'s number'), isEnabled: yesNo('Whether it is allowed') })))
      }
    }
  },
  GET: (req, res) => handleGet(req, res),
  PUT: (req, res) => handlePut(req, res)
});

async function handleGet(req, res) {
  const { roleId } = req.query;

  if (roleId) {
    // Get specific role with permissions grouped by category
    const role = await prisma.system_roles.findUnique({
      where: { id: roleId }
    });

    if (!role) {
      return res.status(404).json({ error: 'Role not found' });
    }

    // Get all permissions
    const allPermissions = await prisma.permissions.findMany({
      where: { isActive: true },
      orderBy: [{ category: 'asc' }, { name: 'asc' }]
    });

    // Get this role's default permissions
    const rolePerms = await prisma.role_permissions.findMany({
      where: { roleId: role.id },
      select: { permissionId: true }
    });
    const enabledIds = new Set(rolePerms.map(rp => rp.permissionId));

    // Group by category
    const permissionsByCategory = {};
    for (const perm of allPermissions) {
      if (!permissionsByCategory[perm.category]) {
        permissionsByCategory[perm.category] = [];
      }
      permissionsByCategory[perm.category].push({
        id: perm.id,
        key: perm.key,
        name: perm.name,
        description: perm.description,
        resource: perm.resource,
        action: perm.action,
        scope: perm.scope,
        isEnabled: enabledIds.has(perm.id)
      });
    }

    return res.status(200).json({
      role: {
        id: role.id,
        slug: role.slug,
        name: role.name,
        description: role.description,
        hierarchyLevel: role.hierarchyLevel
      },
      permissionsByCategory,
      totalEnabled: enabledIds.size,
      totalPermissions: allPermissions.length
    });
  }

  // No roleId — return all roles with permission counts
  const roles = await prisma.system_roles.findMany({
    where: { isActive: true },
    orderBy: { hierarchyLevel: 'asc' },
    include: {
      _count: { select: { role_permissions: true } }
    }
  });

  return res.status(200).json({
    roles: roles.map(r => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      hierarchyLevel: r.hierarchyLevel,
      permissionCount: r._count.role_permissions
    }))
  });
}

async function handlePut(req, res) {
  const { roleId, permissionId, isEnabled, updates } = req.body;

  const role = await prisma.system_roles.findUnique({
    where: { id: roleId }
  });

  if (!role) {
    return res.status(404).json({ error: 'Role not found' });
  }

  // Handle bulk updates
  if (updates) {
    let added = 0;
    let removed = 0;

    for (const update of updates) {
      const result = await togglePermission(role.id, update.permissionId, update.isEnabled);
      if (result.action === 'added') added++;
      if (result.action === 'removed') removed++;
    }

    return res.status(200).json({
      success: true,
      message: `Updated ${updates.length} permissions (${added} added, ${removed} removed)`
    });
  }

  // Handle single update
  if (permissionId == null || isEnabled == null) {
    return res.status(400).json({ error: 'permissionId and isEnabled are required' });
  }

  const result = await togglePermission(role.id, permissionId, isEnabled);

  if (result.error) {
    return res.status(400).json({ error: result.error });
  }

  return res.status(200).json({ success: true, ...result });
}

async function togglePermission(roleId, permissionId, isEnabled) {
  const permission = await prisma.permissions.findUnique({
    where: { id: permissionId }
  });

  if (!permission) {
    return { error: 'Permission not found' };
  }

  if (isEnabled) {
    // Add permission to role (upsert to avoid duplicates)
    await prisma.role_permissions.upsert({
      where: {
        roleId_permissionId: { roleId, permissionId: permission.id }
      },
      update: {},
      create: { roleId, permissionId: permission.id }
    });
    return { action: 'added', permissionKey: permission.key };
  } else {
    // Remove permission from role
    await prisma.role_permissions.deleteMany({
      where: { roleId, permissionId: permission.id }
    });
    return { action: 'removed', permissionKey: permission.key };
  }
}
