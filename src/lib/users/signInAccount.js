/**
 * What the sign-in service holds of a person or an organization, for deleting them. What is gone there already counts as
 * done. Any other failure is thrown, so that the record here stays and it can be tried again.
 */

import { membershipRoleSlug } from '../auth/workosMemberships.js';

const unlessGone = async (removal) => {
  try {
    await removal;
  } catch (error) {
    if (error?.status !== 404) throw error;
  }
};

/** The account of a person: the one in their record, or else the one with their address */
export async function accountOf(workos, person) {
  if (person.workos_user_id || !person.email) return person.workos_user_id || null;
  const { data } = await workos.userManagement.listUsers({ email: person.email });
  return data?.[0]?.id || null;
}

export async function deleteAccount(workos, accountId) {
  if (accountId) await unlessGone(workos.userManagement.deleteUser(accountId));
}

/** Deletes an organization at the sign-in service, with its memberships there */
export async function deleteSignInOrganization(workos, workosOrgId) {
  if (workosOrgId) await unlessGone(workos.organizations.deleteOrganization(workosOrgId));
}

/** Every membership of an account in one organization, also one that is off or not accepted yet */
async function membershipsAt(workos, accountId, workosOrgId) {
  if (!accountId || !workosOrgId) return [];
  try {
    const { data } = await workos.userManagement.listOrganizationMemberships({
      userId: accountId,
      organizationId: workosOrgId,
      statuses: ['active', 'inactive', 'pending']
    });
    return data;
  } catch (error) {
    if (error?.status === 404) return []; // the account itself is gone there
    throw error;
  }
}

/**
 * Ends the membership at the sign-in service too: from there it would come back at the next sign-in
 * @returns {Promise<string[]>} What was ended there, by its id
 */
export async function endMembership(workos, accountId, workosOrgId) {
  const ids = (await membershipsAt(workos, accountId, workosOrgId)).map(({ id }) => id);
  for (const id of ids) await unlessGone(workos.userManagement.deleteOrganizationMembership(id));
  return ids;
}

/** Switches the membership off at the sign-in service, which keeps the role. One that isn't accepted yet can only be taken back */
export async function switchMembershipOff(workos, accountId, workosOrgId) {
  for (const { id, status } of await membershipsAt(workos, accountId, workosOrgId)) {
    if (status === 'active') await unlessGone(workos.userManagement.deactivateOrganizationMembership(id));
    if (status === 'pending') await unlessGone(workos.userManagement.deleteOrganizationMembership(id));
  }
}

/** Switches it on again. @returns {Promise<Object|null>} The membership with its role, or null when it has ended there: then nothing can be switched on */
export async function switchMembershipOn(workos, accountId, workosOrgId) {
  const known = (await membershipsAt(workos, accountId, workosOrgId)).find(({ status }) => status !== 'pending');
  if (known?.status === 'inactive') await workos.userManagement.reactivateOrganizationMembership(known.id);
  return known ?? null;
}

/** The role of a membership at this moment. @returns {Promise<string|null>} Null when it has ended there */
export async function currentRole(workos, membershipId) {
  try {
    return membershipRoleSlug(await workos.userManagement.getOrganizationMembership(membershipId));
  } catch (error) {
    if (error?.status === 404) return null;
    throw error;
  }
}
