/**
 * What the sign-in service holds of a person or an organization, for deleting them. What is gone there already counts as
 * done. Any other failure is thrown, so that the record here stays and it can be tried again.
 */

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

/**
 * Ends the membership at the sign-in service too: from there it would come back at the next sign-in
 * @returns {Promise<string[]>} What was ended there, by its id
 */
export async function endMembership(workos, accountId, workosOrgId) {
  if (!accountId || !workosOrgId) return [];
  const { data } = await workos.userManagement.listOrganizationMemberships({
    userId: accountId,
    organizationId: workosOrgId,
    statuses: ['active', 'inactive', 'pending']
  });
  for (const { id } of data) await unlessGone(workos.userManagement.deleteOrganizationMembership(id));
  return data.map(({ id }) => id);
}
