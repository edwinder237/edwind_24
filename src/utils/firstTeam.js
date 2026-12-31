import axios from 'utils/axios';

/**
 * Invites the people named at a sign-up or an onboarding, once the organisation is there. What wasn't
 * begun in time is asked for again, as long as that gets further. It never fails: the way to the
 * payment doesn't depend on it, and people can be invited later too.
 */
export async function inviteFirstTeam(teamInvites) {
  const wanted = teamInvites.filter(({ email }) => email?.trim());
  let before = wanted.length;
  while (before > 0) {
    let left;
    try {
      ({ left } = (await axios.post('/api/onboarding/invitations', { teamInvites: wanted })).data);
    } catch {
      return;
    }
    if (!(left < before)) return;
    before = left;
  }
}
