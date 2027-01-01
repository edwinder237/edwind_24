/**
 * Saves the people of a file in a project: new people with their tool login, and people who are here already.
 *
 * Each row is saved whole or refused whole, and a refused one takes nobody else with it. They are still written
 * together, which costs the database a few questions instead of a few for each person: when it refuses, nobody of them
 * is saved, and each half is tried by itself, until the row that it refuses is alone. When it isn't a row that is the
 * reason, or the time is up, nothing more is tried: who was saved stays saved, and the others are refused.
 */
import { NotFoundError } from '../errors/index.js';
import { inTime } from '../inTime.js';
import { enrolAll } from '../projects/projectMembers.js';
import { findPeopleByAddress } from './byAddress.js';
import { saidOtherwise } from './personFields.js';

// What the import window sends for a row whose role column is empty
const NO_ROLE_GIVEN = 'participant';
const BY_IMPORT = 'csv-import';

/** The host stops a request after 15 seconds. All of an import ends before it, so that the person still gets an answer */
export const MOST_TIME = 10_000;

class TimeIsUp extends Error {
  constructor(...args) {
    super(...args);
    this.name = 'TimeIsUp';
  }
}

/**
 * What the database says of a value or a link (Prisma's numbers), or of somebody who writes the same record at the
 * moment (P2034). Not in here: no connection, no free one, a transaction whose time is up
 */
const OF_A_ROW = new Set(['P2000', 'P2002', 'P2003', 'P2004', 'P2005', 'P2006', 'P2007', 'P2011', 'P2012', 'P2013', 'P2020', 'P2023', 'P2025', 'P2033', 'P2034']);
/** The same where Prisma only passes on what PostgreSQL said: its classes for data, links, conflicts and lengths */
const OF_A_ROW_IN_POSTGRES = /\bcode: "(22|23|40|54)\w{3}"/;

/** Can one row be the reason, so that the others are worth another try? */
const isOfARow = (error) => error instanceof NotFoundError // what a row points to is gone
  || OF_A_ROW.has(error?.code)
  || (error?.name === 'PrismaClientUnknownRequestError' && OF_A_ROW_IN_POSTGRES.test(error.message));

/** How long an import waits until it asks again whether it is its turn. Not always the same, so that several don't ask together */
const aMoment = () => new Promise((resolve) => { setTimeout(resolve, 100 + Math.random() * 150); });

/** What a login is known by. JSON, so that no two different ones look the same */
const loginKey = (participantId, { tool, username }) => JSON.stringify([participantId, tool, username]);

/** All of these rows, each of another person, or an error and none of them. What becomes of each, in their order; null when another import has its turn */
const saveTogether = (own, { project, roleFor, limits }, rows) => own.$transaction(async (db) => {
  // One import at a time for all who share these people, or two of the same file both find a login missing and add it.
  // The next one doesn't wait in here, where it would keep a connection from everybody else. The lock ends with this
  // transaction. No question takes longer than there is time, and when the host freezes this code halfway, the database
  // ends the transaction itself
  const most = String(limits.timeout);
  const [{ free }] = await db.$raw.$queryRaw`SELECT set_config('statement_timeout', ${most}, true), set_config('idle_in_transaction_session_timeout', ${most}, true), pg_try_advisory_xact_lock(hashtextextended(${`import-people ${project.sub_organizationId}`}, 0)) AS free`;
  if (!free) return null;

  // Whoever has this address IN THIS SUB-ORGANIZATION is the same person
  const withAddress = (addresses) => findPeopleByAddress(db, project.sub_organizationId, addresses);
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
}, limits);

/**
 * Who can't be written together with the others: somebody the file has twice, and a new person whose address or
 * external ID is taken. The database refuses those, or not, one by one; the others don't have to be tried again for them.
 */
async function goAlone(own, { project, here }, rows) {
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
    select: { email: true, sub_organization: true, externalId: true, trainingRecipientId: true }
  });
  const sameAddress = taken.filter((one) => one.sub_organization === project.sub_organizationId);
  const takenAddresses = new Set(sameAddress.map(({ email }) => email));
  const takenIds = new Set(taken.filter((one) => one.trainingRecipientId === project.trainingRecipientId).map(({ externalId }) => externalId));

  const seen = new Set();
  const alone = new Set();
  for (const row of rows) {
    const { email, externalId } = row.person;
    const marks = [`address ${email}`, ...(externalId ? [`external ID ${externalId}`] : [])];
    const isTaken = !here.has(email) && (takenAddresses.has(email) || (externalId && takenIds.has(externalId)));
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
 * @param {Map<string, Object>} file.here - Who of them is here already, by address (byAddress.js)
 * @param {number} file.until - When the time is up: the request's start and MOST_TIME
 * @returns {Promise<Map<Object, { participant: Object, isNew: boolean, roleNotFound: boolean, notTaken: string[] }|{ error: Error, isStopped?: true }>>}
 *   What became of each row. isStopped: not because of the row
 */
export async function importPeople(own, { project, roleFor, rows, here, until }) {
  const outcomes = new Map();
  let stopped = null;
  const before = (work) => inTime(work, until - Date.now(), () => { throw new TimeIsUp(); });

  const saveInTurn = async (some) => {
    for (;;) {
      const left = until - Date.now();
      if (left <= 0) throw new TimeIsUp();
      // Both together are what is left. So what is saved after the time is up is taken back, and nobody is saved of whom
      // the answer said that they aren't
      const maxWait = Math.ceil(Math.min(2000, left / 2));
      const saved = await before(saveTogether(own, { project, roleFor, limits: { maxWait, timeout: Math.ceil(left - maxWait) } }, some));
      if (saved) return saved;
      await before(aMoment());
    }
  };

  const save = async (some) => {
    if (some.length === 0) return;
    if (!stopped) {
      try {
        const saved = await saveInTurn(some);
        some.forEach((row, index) => outcomes.set(row, saved[index]));
        return;
      } catch (error) {
        if (!isOfARow(error)) {
          stopped = error;
        } else if (some.length === 1) {
          outcomes.set(some[0], { error });
          return;
        } else {
          const half = Math.ceil(some.length / 2);
          await save(some.slice(0, half));
          await save(some.slice(half));
          return;
        }
      }
    }
    for (const row of some) outcomes.set(row, { error: stopped, isStopped: true });
  };

  let alone = new Set();
  if (rows.length > 1) {
    try {
      alone = await before(goAlone(own, { project, here }, rows));
    } catch (error) {
      stopped = error;
    }
  }
  await save(rows.filter((row) => !alone.has(row)));
  for (const row of alone) await save([row]);
  return outcomes;
}
