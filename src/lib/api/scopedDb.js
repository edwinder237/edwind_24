/**
 * req.db: the database, for the caller's organization only. Written as Prisma is, without the organization:
 *
 *   const event = await req.db.events.findFirst({ where: { id }, include: { course: true } });
 *   await req.db.$transaction(async (db) => {            // the same filter in there
 *     await db.groups.update({ where: { id: groupId }, data: { groupName } });
 *     await db.group_participants.create({ data: { groupId, participantId } });
 *   });
 *
 * - Another organization's record isn't found, can't be changed, and isn't in a list or a link of an own one
 *   (lib/prisma/ownRecords.js says exactly what).
 * - A new record, and a changed link, can only point to the caller's own records. Otherwise it is "not found".
 * - A `where` is the route's own words: what it asks of links isn't filtered. So never build one from the request.
 * - The condition on a link is put into every list, also an inner one. On a big inner list (the people of each session)
 *   that can be slow, and only from the 6th time on: docs/lessons.md (2027-01-01) says how to see it and what to do.
 * - Left to the route: what of a visitor may be shown (lib/projects/projectAnswer.js), and ids without a link in the schema.
 * - Refused: people, organizations and lists that everybody shares; a write that reaches another record than its own.
 * - `$raw`: the unfiltered client, in a transaction the transaction's. Only after a check of one's own.
 */
import prisma from '../prisma.js';
import { NotFoundError, InvalidSubOrganizationError, ValidationError } from '../errors/index.js';
import { hasOwner, isUnderParentsOf, keepsDeleted, leftOutBy, linksIn, ownQuery, ownWhere } from '../prisma/ownRecords.js';
import { OTHER_OWNERS, TENANCY_FIELDS, readSubOrganizationIds, subOrganizationForNew } from '../prisma/tenancy.js';

const ASKS = ['findMany', 'findFirst', 'findFirstOrThrow', 'findUnique', 'findUniqueOrThrow', 'count', 'aggregate', 'groupBy', 'delete', 'deleteMany'];

/** How many records a filtered link leaves out, once for each kind. Only the number. Until the log has been read: docs/maintenance.md */
const counted = new Set();
function countLeftOut(links, ids) {
  for (const [model, name] of links) {
    const key = `${model}.${name} ${ids}`;
    if (counted.has(key)) continue;
    counted.add(key);
    const { model: of, where } = leftOutBy(model, name, ids);
    prisma[of].count({ where }).then((count) => {
      if (count > 0) console.warn(`req.db leaves out ${count} of ${of}, for ${model}.${name}`);
    }, () => { counted.delete(key); });
  }
}

/** Every record that is pointed to is the caller's. A deleted one too: whether it may still be used is for the route */
async function requireOwn(client, links, ids) {
  const wanted = Map.groupBy(links, ([model]) => model);
  if (wanted.get('sub_organizations')?.some(([, id]) => !ids.includes(id))) throw new InvalidSubOrganizationError('Sub-organization does not belong to current organization');
  wanted.delete('sub_organizations');
  for (const [model, all] of wanted) {
    const own = [...new Set(all.map(([, id]) => id))];
    const found = await client[model].count({ where: { id: { in: own }, AND: [ownWhere(model, ids)], ...(keepsDeleted(model) && { deletedAt: {} }) } });
    if (found !== own.length) throw new NotFoundError('Something that was chosen isn\'t there any more. Reload the page and try again');
  }
}

/**
 * Two steps as one promise that starts when it is waited for, as the client's own do. So nothing has happened yet when
 * it is put in a list for $transaction, where it can't be: there each step has to be the client's own.
 */
const checkedWrites = new WeakSet();
function whenWaitedFor(work) {
  let running;
  const run = () => (running ??= work());
  const promise = { then: (...then) => run().then(...then), catch: (onError) => run().catch(onError), finally: (last) => run().finally(last) };
  checkedWrites.add(promise);
  return promise;
}

function ownModel(client, orgContext, model) {
  const ids = readSubOrganizationIds(orgContext);
  if (!ids) throw new ValidationError('Organization context is required');

  const ask = (operation, args) => {
    const { args: own, links } = ownQuery(model, operation, args, ids);
    countLeftOut(links, ids);
    return client[model][operation](own);
  };
  /** Checks first when there is something to check. Otherwise the client's own promise, which a list of steps needs */
  const afterCheck = (data, write) => {
    const links = data.flatMap((one) => linksIn(model, one));
    return links.length > 0 ? whenWaitedFor(() => requireOwn(client, links, ids).then(write)) : write();
  };
  const field = TENANCY_FIELDS[model];
  const placed = (data) => {
    if (!field || (data?.[field] ?? null) !== null) return data;
    const place = subOrganizationForNew(orgContext);
    if (place === null) throw new ValidationError('No sub-organizations available');
    return { ...data, [field]: place };
  };
  const addMany = (operation) => (args) => {
    const data = [args.data].flat().map(placed);
    return afterCheck(data, () => ask(operation, { ...args, data }));
  };

  return {
    ...Object.fromEntries(ASKS.map((operation) => [operation, (args) => ask(operation, args)])),
    update: (args) => afterCheck([args.data], () => ask('update', args)),
    updateMany: (args) => afterCheck([args.data], () => ask('updateMany', args)),
    create: (args) => {
      const data = placed(args.data);
      return afterCheck([data], () => ask('create', { ...args, data }));
    },
    createMany: addMany('createMany'),
    createManyAndReturn: addMany('createManyAndReturn'),
    upsert: (args) => {
      const create = placed(args.create);
      // Looked up by the same parent that the new one gets: that one is checked, so what is found is own. Without a
      // filter Prisma does it in one step, and two at the same moment can't collide
      const isOwn = isUnderParentsOf(model, args.where, create);
      return afterCheck([create, args.update], () => {
        const { args: own, links } = ownQuery(model, isOwn ? 'create' : 'update', args, ids);
        countLeftOut(links, ids);
        return client[model].upsert({ ...own, create });
      });
    },
  };
}

/**
 * @param {Object} orgContext - req.orgContext
 * @param {Object} [client] - In a transaction: the transaction's
 */
export function createScopedDb(orgContext, client = prisma) {
  const own = {
    $raw: client,
    $orgContext: orgContext,
    $transaction: client === prisma
      ? (work, options) => {
        if (typeof work === 'function') return prisma.$transaction((tx) => work(createScopedDb(orgContext, tx)), options);
        if (work.some((step) => checkedWrites.has(step))) throw new Error('A write with a link is checked first, so it can\'t be in a list. Use req.db.$transaction(async (db) => { … }).');
        return prisma.$transaction(work, options);
      }
      : undefined,
  };
  return new Proxy({}, {
    get(_, name) {
      if (Object.hasOwn(own, name)) return own[name];
      if (hasOwner(name)) return ownModel(client, orgContext, name);
      // Refused rather than handed over unchecked
      if (Object.hasOwn(OTHER_OWNERS, name)) ownWhere(name, []);
      return undefined;
    },
  });
}
