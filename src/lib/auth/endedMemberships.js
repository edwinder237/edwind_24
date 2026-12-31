/**
 * The memberships that were ended here just now, by their id at the sign-in service. A look-up that asked the
 * service before that still lists them, and must not write them again. Whoever is invited again gets a
 * membership with an id of its own, so that one counts at once.
 *
 * They are noted in the info of the person (`endedMemberships`), who is held while one is ended or written.
 */

/** For this long a look-up that was under way can still bring what was before a change */
export const SETTLED_MS = 60 * 1000;

// `now` is by the database's clock: another server reads the note
const stillNoted = (info, now) => Object.entries(info?.endedMemberships ?? {}).filter(([, endedAt]) => now - Date.parse(endedAt) < SETTLED_MS);

/** @returns {boolean} Whether this membership was ended here just now */
export const wasEnded = (info, membershipId, now) => stillNoted(info, now).some(([id]) => id === membershipId);

/** The info of a person with these memberships noted as ended, and without the ones from longer ago */
export const withEnded = (info, membershipIds, now) => ({
  ...info,
  endedMemberships: Object.fromEntries([...stillNoted(info, now), ...membershipIds.map((id) => [id, now.toISOString()])])
});
