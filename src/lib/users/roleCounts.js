/**
 * How many people hold each role, for the owner console. Numbers only, no names.
 *
 * Counted: active accounts with an active membership of an organization that is not deleted, except
 * administrators. A person who belongs to two organizations counts in both. The role is decided as
 * permissionService.js does: the assigned one, whatever its isActive says, or else what the sign-in
 * role gives by itself.
 */

import { Prisma } from '@prisma/client';
import { getSignInStanding } from '../auth/permissionService.js';
import { policyRoleOf } from '../auth/policyMap.js';
import { isAdmin } from '../auth/roleNormalization.js';

/** The count runs over every organization. It is stopped after this many milliseconds. */
const TIME_LIMIT = 3000;

/** The role of the people in one row of the query, and its level */
function roleOf({ role, level, signInRole }) {
  if (role !== null) return { role, level, signInOnly: false, signedInAs: null };

  const { hierarchyLevel, isClientAdmin } = getSignInStanding(signInRole);
  // An administrator's name that policyMap.js doesn't know keeps its own name
  const name = isClientAdmin ? signInRole : policyRoleOf(signInRole);
  if (name !== 'Member') return { role: name, level: hierarchyLevel, signInOnly: true, signedInAs: null };

  // A name the app doesn't know gives no more than "member" does. It is shown, so that somebody can look into it
  const known = !signInRole || signInRole.toLowerCase().trim() === 'member';
  return { role: null, level: hierarchyLevel, signInOnly: false, signedInAs: known ? null : signInRole };
}

const KEYS = ['role', 'level', 'signInOnly', 'signedInAs'];

function add(list, found, people) {
  const same = list.find((row) => KEYS.every((key) => row[key] === found[key]));
  if (same) same.people += people;
  else list.push({ ...found, people });
}

/** Highest role first, people without one last */
const inOrder = (a, b) =>
  (a.role === null) - (b.role === null) || a.level - b.level || a.signInOnly - b.signInOnly ||
  (a.role ?? a.signedInAs ?? '').localeCompare(b.role ?? b.signedInAs ?? '');

/**
 * @param {Object} db - The Prisma client
 * @returns {Promise<{ total: Array, byOrganization: Object<string, Array> }>} Lists of
 *   { role, level, signInOnly, signedInAs, people }. `signInOnly`: nobody assigned the role, the
 *   sign-in role gives it. `role` is null for people who have neither; `signedInAs` is then their
 *   sign-in role, if the app doesn't know it
 */
export async function countRoles(db) {
  const [, rows] = await db.$transaction([
    db.$executeRaw(Prisma.sql`SELECT set_config('statement_timeout', ${String(TIME_LIMIT)}, true)`),
    db.$queryRaw(Prisma.sql`
      SELECT m."organizationId" AS "organizationId", r."name" AS "role", r."hierarchyLevel" AS "level", m."workos_role" AS "signInRole", COUNT(*) AS "people"
      FROM "organization_memberships" m
      JOIN "organizations" o ON o."id" = m."organizationId"
      JOIN "users" u ON u."id" = m."userId"
      LEFT JOIN "user_role_assignments" a ON a."userId" = m."userId" AND a."organizationId" = m."organizationId"
      LEFT JOIN "system_roles" r ON r."id" = a."roleId"
      WHERE o."deletedAt" IS NULL AND u."isActive" AND u."deletedAt" IS NULL AND m."status" = 'active'
      GROUP BY m."organizationId", r."name", r."hierarchyLevel", m."workos_role"
    `)
  ]);

  const total = [];
  const byOrganization = {};
  for (const row of rows) {
    // An administrator needs no role. Decided here, by the function the routes use
    if (isAdmin(row.signInRole)) continue;
    const found = roleOf(row);
    add((byOrganization[row.organizationId] ??= []), found, Number(row.people));
    add(total, found, Number(row.people));
  }
  for (const list of [total, ...Object.values(byOrganization)]) list.sort(inOrder);
  return { total, byOrganization };
}
