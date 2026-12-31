/**
 * How many people hold each role, for the owner console. Numbers only, no names.
 *
 * Counted: active accounts with an active membership, except administrators, who need no role.
 * A person who belongs to two organizations counts in both. The role is looked up as
 * permissionService.js does, which reads an assignment whatever its isActive says.
 */

import { Prisma } from '@prisma/client';
import { ADMIN_ROLES } from '../auth/permissionService.js';

/** The count runs over every organization. It is stopped after this many milliseconds. */
const TIME_LIMIT = 3000;

/**
 * @param {Object} db - The Prisma client
 * @returns {Promise<{ total: Array, byOrganization: Object<string, Array> }>} Lists of
 *   { role, people }, highest role first; `role` is null for people without one, who come last
 */
export async function countRoles(db) {
  const [, rows] = await db.$transaction([
    db.$executeRaw(Prisma.sql`SELECT set_config('statement_timeout', ${String(TIME_LIMIT)}, true)`),
    db.$queryRaw(Prisma.sql`
      SELECT m."organizationId" AS "organizationId", r."name" AS "role", r."hierarchyLevel" AS "level", COUNT(*) AS "people"
      FROM "organization_memberships" m
      JOIN "users" u ON u."id" = m."userId"
      LEFT JOIN "user_role_assignments" a ON a."userId" = m."userId" AND a."organizationId" = m."organizationId"
      LEFT JOIN "system_roles" r ON r."id" = a."roleId"
      WHERE u."isActive" AND u."deletedAt" IS NULL AND m."status" = 'active'
        AND LOWER(m."workos_role") NOT IN (${Prisma.join(ADMIN_ROLES)})
      GROUP BY m."organizationId", r."name", r."hierarchyLevel"
    `)
  ]);

  const last = (row) => row.level ?? Infinity;
  const sorted = [...rows].sort((a, b) => (last(a) === last(b) ? String(a.role).localeCompare(String(b.role)) : last(a) - last(b)));
  const byOrganization = {};
  const total = new Map();
  for (const { organizationId, role, people } of sorted) {
    (byOrganization[organizationId] ??= []).push({ role, people: Number(people) });
    total.set(role, (total.get(role) ?? 0) + Number(people));
  }
  return { total: [...total].map(([role, people]) => ({ role, people })), byOrganization };
}
