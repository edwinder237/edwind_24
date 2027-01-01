/**
 * Where a person works. `sub_organizationId` says it for the organization that they are in at the moment. Their info
 * notes it for the others (`places`), so that they find their own place again when they come back.
 *
 * - A note goes by the number of the membership there, not by the organization. Who is removed and invited again has a
 *   membership with another number, so an old place never comes back by itself.
 * - It counts only while that sub-organization is there and belongs to that organization.
 * - It lets nobody in anywhere: whoever reads it has checked the membership before.
 *
 * Call these only for who holds the person (organizationPeople.js): their info holds more than this.
 * `person` needs info, sub_organizationId, sub_organization and `organization_memberships` as in PLACED there.
 */
import { FULL_PERMISSION_ROLES } from '../auth/roleNormalization.js';

const membershipIn = (person, organizationId) => person.organization_memberships.find(({ organization }) => organization.id === organizationId);

const notesOf = (person) => {
  const ids = person.organization_memberships.map((one) => one.workos_membership_id);
  return Object.fromEntries(Object.entries(person.info?.places ?? {}).filter(([id]) => ids.includes(id)));
};

const withNotes = ({ places, ...info }, notes) => (Object.keys(notes).length > 0 ? { ...info, places: notes } : info);

/**
 * Where somebody works in an organization that they come to: where they did before, in its only sub-organization, or in
 * the first when they manage it. Otherwise none is chosen, because that would show somebody data that nobody gave them.
 */
export async function placeIn(db, person, organizationId) {
  const membership = membershipIn(person, organizationId);
  const noted = notesOf(person)[membership?.workos_membership_id];
  if (noted && await db.sub_organizations.findFirst({ where: { id: noted, organizationId }, select: { id: true } })) return noted;
  const places = await db.sub_organizations.findMany({ where: { organizationId }, orderBy: { id: 'asc' }, take: 2, select: { id: true } });
  const managesIt = FULL_PERMISSION_ROLES.includes(membership?.workos_role?.toLowerCase().trim());
  return places.length === 1 || managesIt ? places[0]?.id ?? null : null;
}

/**
 * What is written when somebody works there from now on. Where they worked in the organization they leave is noted.
 * Without a place they aren't a newcomer, who would set up an organization of their own.
 * @param {{ place: number|null, organizationId?: string }} to - No organization: they work nowhere
 * @param {Object} [info] - Their info, when something else in it changes too
 */
export function movedTo(person, { place, organizationId }, info = person.info ?? {}) {
  const notes = notesOf(person);
  const from = person.sub_organization?.organizationId;
  const left = from && from !== organizationId ? membershipIn(person, from) : undefined;
  if (left) notes[left.workos_membership_id] = person.sub_organizationId;
  delete notes[membershipIn(person, organizationId)?.workos_membership_id];
  return { sub_organizationId: place, info: withNotes({ ...info, ...(place === null && { onboardingComplete: true }) }, notes) };
}

/** Their info without the notes of memberships that ended */
export const withoutOldPlaces = (person, info) => withNotes(info, notesOf(person));
