/**
 * What is in a sub-organization. Deleting one is for good and takes everything that links to it along, so it is refused
 * while anything of these is left. What was deleted in the app counts too: most of it is only marked, and kept.
 * A test reads the schema: what links to a sub-organization is named here, or in GOES_ALONG with the reason.
 */

/**
 * The link to it on sub_organizations, how a sentence calls one and many, and
 * - marked: deleting one only marks it
 * - stays: nobody can move one to another sub-organization, or get rid of it
 * - off: one can only be switched off. Switched off it isn't in the way: all that could use it is counted
 */
export const LEFT_IN_IT = Object.freeze({
  projects: { one: 'project', many: 'projects', marked: true, stays: true },
  courses: { one: 'course', many: 'courses', marked: true, stays: true },
  training_recipients: { one: 'training recipient', many: 'training recipients', marked: true, stays: true },
  instructors: { one: 'instructor', many: 'instructors', marked: true, stays: true },
  course_tags: { one: 'course tag', many: 'course tags', stays: true },
  curriculums: { one: 'curriculum', many: 'curriculums' },
  users: { one: 'user', many: 'users', marked: true },
  participant_roles: { one: 'participant role', many: 'participant roles', off: true },
  topics: { one: 'topic', many: 'topics', off: true },
  organization_tools: { one: 'tool', many: 'tools', off: true },
});
/** Participants name theirs without a link in the schema: nothing would delete them, and nobody would reach them */
const KINDS = { participants: { one: 'participant', many: 'participants', marked: true, stays: true }, ...LEFT_IN_IT };

/** What may go along besides what is switched off, and why */
export const GOES_ALONG = Object.freeze({
  notifications: 'The app makes them by itself, about projects, and nobody can delete one',
});

/** The role that the app puts into each sub-organization by itself, as long as nobody changed or uses it */
const UNTOUCHED_DEFAULT_ROLE = { isSystemDefault: true, updatedBy: null, participants: { none: {} }, course_participant_roles: { none: {} }, module_participant_roles: { none: {} } };

const whichOf = (name, { marked, off }, deletedAt) => {
  if (marked) return { where: { deletedAt } }; // said on purpose: without it the shared client may leave the marked ones out
  if (name === 'participant_roles') return { where: { isActive: true, NOT: UNTOUCHED_DEFAULT_ROLE } };
  return off ? { where: { isActive: true } } : true;
};

async function countEach(db, id, deletedAt) {
  const kinds = Object.entries(LEFT_IN_IT).filter(([, { marked }]) => marked || deletedAt === null);
  const { _count } = await db.sub_organizations.findUnique({
    where: { id },
    select: { _count: { select: Object.fromEntries(kinds.map(([name, kind]) => [name, whichOf(name, kind, deletedAt)])) } },
  });
  return { ..._count, participants: await db.participants.count({ where: { sub_organization: id, deletedAt } }) };
}

/**
 * @param {Object} db - The transaction that deletes it, holding it
 * @returns {Promise<{ counts: Object<string, number>, deleted: Object<string, number> }>} How many of each kind, and how many that are marked as deleted
 */
export const leftIn = async (db, id) => ({ counts: await countEach(db, id, null), deleted: await countEach(db, id, { not: null }) });

const listed = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);
const counted = (count, { one, many }, word = '') => (count > 0 ? [`${count} ${word}${count === 1 ? one : many}`] : []);

/** @returns {string|null} What is still in it and whether that can change, or null when it may be deleted */
export function whatIsLeft({ counts, deleted }) {
  const kinds = Object.entries(KINDS);
  const parts = kinds.flatMap(([name, kind]) => [...counted(counts[name], kind), ...counted(deleted[name], kind, 'deleted ')]);
  if (parts.length === 0) return null;
  const stays = kinds.filter(([name, kind]) => deleted[name] > 0 || (kind.stays && counts[name] > 0)).map(([, { many }]) => many);
  return stays.length > 0
    ? `This sub-organization can't be deleted. In it: ${listed(parts)}. The app keeps ${listed(stays)} for your records, also deleted ones.`
    : `This sub-organization can't be deleted yet. Still in it: ${listed(parts)}. Move, delete or switch off what is left first.`;
}

/** Holds the organization's sub-organizations until the transaction ends: nobody links anything to them or deletes one meanwhile */
export const holdSubOrganizations = (tx, organizationId) => tx.$queryRaw`SELECT "id" FROM "sub_organizations" WHERE "organizationId" = ${organizationId} ORDER BY "id" FOR UPDATE`;
