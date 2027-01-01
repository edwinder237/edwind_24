/**
 * Saves the people of a file in a project: new people with their tool login, and people who are here already.
 *
 * Each row is saved whole or refused whole, and a refused one takes nobody else with it. They are still written
 * together, which costs the database a few questions instead of a few for each person: when it refuses, nobody of them
 * is saved, and each half is tried by itself, until the row that it refuses is alone.
 */
import { enrolAll } from '../projects/projectMembers.js';
import { saidOtherwise } from './personFields.js';

// What the import window sends for a row whose role column is empty
const NO_ROLE_GIVEN = 'participant';
const BY_IMPORT = 'csv-import';

/** What a login is known by. JSON, so that no two different ones look the same */
const loginKey = (participantId, { tool, username }) => JSON.stringify([participantId, tool, username]);

/** All of these rows, each of another person, or an error and none of them. What becomes of each, in their order */
const saveTogether = (own, { project, roleFor }, rows) => own.$transaction(async (db) => {
  // Whoever has this address IN THIS SUB-ORGANIZATION is the same person
  const withAddress = async (emails) => {
    const people = await db.participants.findMany({ where: { email: { in: emails }, sub_organization: project.sub_organizationId } });
    return new Map(people.map((participant) => [participant.email, participant]));
  };
  const here = await withAddress(rows.map(({ person }) => person.email));

  const added = [];
  const tagged = new Map();
  const outcomes = rows.map(({ person }) => {
    const { toolAccess, roleId: givenRole, ...details } = person;
    const isRoleGiven = Boolean(givenRole) && givenRole !== NO_ROLE_GIVEN;
    const roleId = givenRole ? roleFor(givenRole) : null;
    const existing = here.get(person.email);
    if (existing) {
      // They stay as they are, only the tag is taken
      if (person.tag) tagged.set(person.tag, [...(tagged.get(person.tag) ?? []), existing.id]);
      const notTaken = saidOtherwise(person, existing);
      if (isRoleGiven && roleId !== existing.roleId) notTaken.push('role');
      return { participant: existing, isNew: false, roleNotFound: false, notTaken };
    }
    added.push({
      ...details,
      tag: person.tag ?? null,
      roleId,
      participantType: person.participantType ?? 'student',
      participantStatus: person.participantStatus ?? 'active',
      profilePrefs: {},
      credentials: {},
      trainingRecipientId: project.trainingRecipientId,
      sub_organization: project.sub_organizationId,
      createdBy: BY_IMPORT,
      updatedby: BY_IMPORT
    });
    return { isNew: true, roleNotFound: !roleId && isRoleGiven, notTaken: [] };
  });

  if (added.length > 0) {
    await db.participants.createMany({ data: added });
    const created = await withAddress(added.map(({ email }) => email));
    outcomes.forEach((outcome, index) => { outcome.participant ??= created.get(rows[index].person.email); });
  }
  for (const [tag, ids] of tagged) await db.participants.updateMany({ where: { id: { in: ids } }, data: { tag } });

  // Their tool logins, without those that are there already. When one can't be saved, the person isn't either
  const logins = rows.flatMap(({ person: { toolAccess } }, index) => (
    toolAccess?.tool && toolAccess.username && toolAccess.accessCode ? [{ ...toolAccess, participantId: outcomes[index].participant.id }] : []));
  const hereIds = [...here.values()].map(({ id }) => id);
  const known = logins.length > 0 && hereIds.length > 0
    ? await db.toolAccesses.findMany({ where: { participantId: { in: hereIds } }, select: { participantId: true, tool: true, username: true } })
    : [];
  const knownKeys = new Set(known.map((login) => loginKey(login.participantId, login)));
  const newLogins = logins.filter((login) => !knownKeys.has(loginKey(login.participantId, login)));
  if (newLogins.length > 0) {
    await db.toolAccesses.createMany({
      data: newLogins.map(({ participantId, tool, username, accessCode, toolType, toolUrl, toolDescription }) => ({
        tool,
        toolType: toolType || tool.toLowerCase(),
        toolUrl: toolUrl || null,
        toolDescription: toolDescription || null,
        username,
        accessCode,
        participantId,
        isActive: true,
        createdBy: BY_IMPORT,
        updatedBy: BY_IMPORT
      }))
    });
  }

  await enrolAll(db, project, outcomes.map(({ participant }) => participant.id));
  return outcomes;
}, { timeout: 30000 });

/**
 * Who can't be written together with the others: somebody the file has twice, and a new person whose address or
 * external ID is taken. The database refuses those, or not, one by one; the others don't have to be tried again for them.
 */
async function goAlone(own, project, rows) {
  const addresses = rows.map(({ person }) => person.email);
  const externalIds = rows.flatMap(({ person }) => person.externalId ?? []);
  const taken = await own.participants.findMany({
    where: {
      deletedAt: {}, // a deleted person still has theirs
      OR: [
        { email: { in: addresses }, sub_organization: project.sub_organizationId },
        { externalId: { in: externalIds }, trainingRecipientId: project.trainingRecipientId }
      ]
    },
    select: { email: true, sub_organization: true, externalId: true, trainingRecipientId: true, deletedAt: true }
  });
  const sameAddress = taken.filter((one) => one.sub_organization === project.sub_organizationId);
  const isHere = new Set(sameAddress.filter((one) => !one.deletedAt).map(({ email }) => email));
  const takenAddresses = new Set(sameAddress.map(({ email }) => email));
  const takenIds = new Set(taken.filter((one) => one.trainingRecipientId === project.trainingRecipientId).map(({ externalId }) => externalId));

  const seen = new Set();
  const alone = new Set();
  for (const row of rows) {
    const { email, externalId } = row.person;
    const marks = [`address ${email}`, ...(externalId ? [`external ID ${externalId}`] : [])];
    const isTaken = !isHere.has(email) && (takenAddresses.has(email) || (externalId && takenIds.has(externalId)));
    if (isTaken || marks.some((mark) => seen.has(mark))) alone.add(row);
    marks.forEach((mark) => seen.add(mark));
  }
  return alone;
}

/**
 * @param {Object} own - req.db
 * @param {Object} file
 * @param {{ id: number, sub_organizationId: number, trainingRecipientId: number }} file.project - Found through req.db
 * @param {(given: string) => number|null} file.roleFor - The project's role that a row names
 * @param {Array<{ person: Object }>} file.rows - As personFields.js reads them, the address in small letters
 * @returns {Promise<Map<Object, { participant: Object, isNew: boolean, roleNotFound: boolean, notTaken: string[] }|{ error: Error }>>}
 *   What became of each row
 */
export async function importPeople(own, { project, roleFor, rows }) {
  const outcomes = new Map();
  const save = async (some) => {
    if (some.length === 0) return;
    try {
      const saved = await saveTogether(own, { project, roleFor }, some);
      some.forEach((row, index) => outcomes.set(row, saved[index]));
    } catch (error) {
      if (some.length === 1) {
        outcomes.set(some[0], { error });
        return;
      }
      const half = Math.ceil(some.length / 2);
      await save(some.slice(0, half));
      await save(some.slice(half));
    }
  };

  const alone = rows.length > 1 ? await goAlone(own, project, rows) : new Set();
  await save(rows.filter((row) => !alone.has(row)));
  for (const row of alone) await save([row]);
  return outcomes;
}
