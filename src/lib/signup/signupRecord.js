/**
 * The person's record that a sign-up makes. It notes which sign-up made it, so that the same browser
 * can go on after a failure, and nobody else's record is ever taken for it.
 */
import { hash } from '../crypto/index.js';
import { onboardingOf } from '../onboarding/onboardingClaim.js';
import { createUser, hasRecord } from '../users/newUsers.js';

/** Which sign-up it is; null for a pass from before there were ids: then nothing can be gone on with */
const signupOf = (pass) => (pass.id ? hash(pass.id) : null);

/** The record this sign-up made at an earlier try, while it isn't finished */
export async function findOwnSignup(db, pass) {
  const user = await db.user.findUnique({ where: { workos_user_id: pass.userId } });
  const record = onboardingOf(user);
  const isOwn = record?.signup && record.signup === signupOf(pass);
  return isOwn && record.state !== 'done' && user.isActive === true && user.sub_organizationId === null ? user : null;
}

/**
 * Makes the record, not marked as onboarded: the last step of the onboarding does that. Looks once more
 * for one, because an invitation can have come in between.
 * @returns {Promise<Object|null>} Null when there is a record that this sign-up didn't make
 */
export async function createSignupRecord(db, { pass, workosUser, firstName, lastName }) {
  if (await hasRecord(db, workosUser)) return findOwnSignup(db, pass);
  try {
    return await createUser(db, {
      id: workosUser.id,
      workos_user_id: workosUser.id,
      email: workosUser.email,
      name: `${firstName} ${lastName}`.trim(),
      firstName,
      lastName,
      password: 'workos_managed',
      isActive: true,
      info: { bio: '', phone: '', workos_user: true, onboardingComplete: false, onboarding: { state: 'waiting', signup: signupOf(pass) } },
      sub_organizationId: null
    });
  } catch (error) {
    // At the very same moment: an invitation, or this sign-up sent twice
    if (error?.code === 'P2002') return findOwnSignup(db, pass);
    throw error;
  }
}
