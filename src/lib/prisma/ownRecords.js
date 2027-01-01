/**
 * What a question to the database has to say so that it reaches the caller's own records only. req.db puts it in
 * (lib/api/scopedDb.js); who owns which model is in tenancy.js. Nothing here asks the database.
 *
 * - The record itself: its owner goes into the question, for an event through its project.
 * - One record asked for by its number: what it is a part of isn't deleted. A module of a deleted course isn't found.
 *   In a list it stays, because what happened in a deleted project still counts.
 * - Lists and links that may be empty, at any depth: another organization's are left out.
 * - A link that is always there can't be left out by itself, so a record counts only when that link is the caller's.
 *   Except visitors: a participant or an instructor of another organization who is in one's own project stays in it.
 *   (A course has no visitors: its instructors are the caller's.)
 *   What may be shown of them is decided by lib/projects/projectAnswer.js.
 */
import { Prisma } from '@prisma/client';
import { ValidationError } from '../errors/index.js';
import { OTHER_OWNERS, OWNED_ALSO_THROUGH, OWNED_THROUGH, isScopedModel, tenancyFieldOf } from './tenancy.js';

const clientName = (name) => name[0].toLowerCase() + name.slice(1);
const MODELS = new Map(Prisma.dmmf.datamodel.models.map(({ name, fields }) => [clientName(name), new Map(fields.map((field) => [field.name, field]))]));
/** What a model calls the keys it has of several fields: groupId_curriculumId */
const KEYS = new Map(Prisma.dmmf.datamodel.models.map(({ name, uniqueIndexes, primaryKey }) => [
  clientName(name), [...uniqueIndexes, ...(primaryKey ? [primaryKey] : [])].map(({ name: own, fields }) => own ?? fields.join('_'))
]));

const VISITORS = Object.freeze({ participant: 'participants', instructor: 'instructors' });
/** Once one of these is deleted, its parts are too. Not a client's rooms: they stay in the list, and sessions are in them */
const WITH_PARTS = new Set(['projects', 'events', 'courses']);
const isPlain = (value) => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

/** True for a model whose records belong to a sub-organization, by a field or through a parent */
export const hasOwner = (model) => typeof model === 'string' && !Object.hasOwn(OTHER_OWNERS, model) && (isScopedModel(model) || Object.hasOwn(OWNED_THROUGH, model));

/** True for a model whose deleted records stay, marked with deletedAt */
export const keepsDeleted = (model) => MODELS.get(model).has('deletedAt');

function fieldOf(model, name) {
  const field = MODELS.get(model).get(name);
  if (!field) throw new Error(`${model} has no field "${name}"`);
  return field;
}

/** A link of a model: the model it leads to, and whether the records there hang under this one (a project's events) */
function linkOf(model, name) {
  const field = fieldOf(model, name);
  const other = clientName(field.type);
  const back = [...MODELS.get(other).values()].find(({ relationName, relationFromFields }) => relationName === field.relationName && relationFromFields?.length);
  const leadsAway = field.relationFromFields?.length > 0;
  return { ...field, other, back: back?.name, isParent: leadsAway && OWNED_THROUGH[model] === name, hangsUnder: !leadsAway && OWNED_THROUGH[other] === back.name };
}

const parentsOf = (model) => [OWNED_THROUGH[model], OWNED_ALSO_THROUGH[model]].filter(Boolean);

/**
 * True when `where` names the same parents as the data of the new record, so that only a record under them can be found.
 * Only what it says outright counts, by itself or in a key of several fields. What stands in AND, OR or NOT doesn't
 */
export function isUnderParentsOf(model, where, data) {
  const keys = parentsOf(model).map((parent) => fieldOf(model, parent).relationFromFields[0]);
  const said = [where, ...KEYS.get(model).map((name) => where[name])].filter(isPlain);
  return keys.length > 0 && keys.every((key) => (data[key] ?? null) !== null && said.some((one) => one[key] === data[key]));
}

/**
 * The filter for a model's own records
 * @param {any} model - What req.db was asked for. Anything that isn't a model with an owner is refused
 * @param {number[]} ids
 * @param {Object|null} [named] - The `where` that names one record. Then the project, the session and the course that it
 *   is a part of aren't deleted either, unless it says something of their deletedAt itself
 */
export function ownWhere(model, ids, named = null) {
  if (!hasOwner(model)) throw new Error(`req.db can't tell whose a record of "${model}" is: ${OTHER_OWNERS[model] ?? 'there is no such model'}. Check it, then use req.db.$raw.${model}.`);
  if (isScopedModel(model)) return { [tenancyFieldOf(model)]: { in: ids } };
  return Object.fromEntries(parentsOf(model).map((name) => {
    const { other } = linkOf(model, name);
    const ofWhole = named && (named[name] ?? {});
    return [name, { ...ownWhere(other, ids, ofWhole), ...(ofWhole && WITH_PARTS.has(other) && ofWhole.deletedAt === undefined && { deletedAt: null }) }];
  }));
}

/**
 * A `where` that asks for one record by its own number, as a request names it. Only `{ id: 7 }`: with `equals`, with a key
 * of several fields and in an upsert a part of something deleted is still found, always the caller's own. So this makes
 * the answer "not found" where a screen asks; it is no wall
 */
const naming = (where) => (typeof where?.id === 'number' ? where : null);

/**
 * The records of a list whose parent isn't another organization's: the same ones as with "is own", because that link is
 * always there. Said this way PostgreSQL can't begin with all that the organization has, and goes by the list.
 */
function notOthers(model, parent, ids) {
  const isOwn = ownWhere(linkOf(model, parent).other, ids);
  return { NOT: { [parent]: { NOT: isOwn } } };
}

/** A `where` with more conditions. What it says itself stays where it is: the client looks for deletedAt there */
const withMore = (where, more) => (more.length > 0 ? { ...where, AND: [where?.AND ?? [], more].flat() } : where);

/** `args` with every link that it asks for filtered, and what the record itself must fulfil for the links that are always there */
function withOwnLinks(model, args, ids, isVisited, leftOut) {
  const out = { ...args };
  const needs = [];
  for (const part of ['include', 'select']) {
    if (!isPlain(args[part])) continue;
    out[part] = { ...args[part] };
    for (const [name, wanted] of Object.entries(args[part])) {
      if (!wanted) continue;
      if (name === '_count') {
        if (!isPlain(wanted.select)) throw new Error(`Say what to count of ${model}: _count: { select: { … } }`);
        const counted = Object.entries(wanted.select).filter(([, count]) => count).map(([list, count]) => {
          const where = withMore(count.where, conditions(linkOf(model, list)));
          return [list, where ? { where } : count];
        });
        out[part]._count = { select: Object.fromEntries(counted) };
        continue;
      }
      if (fieldOf(model, name).kind !== 'object') continue;
      const link = linkOf(model, name);
      const visits = !link.isList && VISITORS[name] === link.other && OWNED_THROUGH[model] !== 'course';
      const [inner, innerNeeds] = withOwnLinks(link.other, wanted === true ? {} : wanted, ids, visits, leftOut);
      const more = [...(visits ? [] : conditions(link)), ...innerNeeds];
      if (link.isList || !link.isRequired) {
        const where = withMore(inner.where, more);
        if (where) inner.where = where;
      } else needs.push(...more.map((condition) => ({ [name]: condition })));
      out[part][name] = Object.keys(inner).length > 0 ? inner : true;
    }
  }
  return [out, needs];

  function conditions(link) {
    if (!hasOwner(link.other)) return [];
    // What hangs under an own record is own, and so is its parent. Not for a visitor: theirs is another organization's
    const isOwnBy = isVisited ? null : link.isParent ? 'parent' : link.hangsUnder ? link.back : null;
    if (isOwnBy === 'parent') return [];
    if (isOwnBy === null) {
      leftOut.push([model, link.name]);
      return [ownWhere(link.other, ids)];
    }
    // Of two parents only the other one is left to ask for: a score under an own enrolment is of an own assessment
    const others = parentsOf(link.other).filter((name) => name !== isOwnBy);
    if (others.length > 0) leftOut.push([model, link.name]);
    return others.map((name) => notOthers(link.other, name, ids));
  }
}

const BY_WHERE = /^(find|count|aggregate|groupBy|update|delete)/;

/**
 * @param {string} model
 * @param {string} operation - As in Prisma: findMany, update, …
 * @param {Object} args - As in Prisma
 * @param {number[]} ids - The caller's sub-organizations
 * @returns {{ args: Object, links: [string, string][] }} The same question about own records only, and the links it filters
 */
export function ownQuery(model, operation, args = {}, ids) {
  const own = ownWhere(model, ids, naming(args.where));
  const links = [];
  const [out, needs] = withOwnLinks(model, args, ids, false, links);
  if (BY_WHERE.test(operation)) {
    // A deleted record can't be changed or deleted again. Reading hides it already (softDelete.js)
    const isThere = /^(update|delete)/.test(operation) && keepsDeleted(model) && args.where?.deletedAt === undefined ? [{ deletedAt: null }] : [];
    out.where = withMore(args.where, [own, ...isThere, ...needs]);
  }
  return { args: out, links };
}

/**
 * How many records ownQuery leaves out for one of its links, of all the caller has: old links to another organization's.
 * @returns {{ model: string, where: Object }} What to count
 */
export function leftOutBy(model, name, ids) {
  const link = linkOf(model, name);
  const others = { NOT: ownWhere(link.other, ids) };
  if (link.isList) return { model: link.other, where: { [link.back]: ownWhere(model, ids), ...others } };
  return { model, where: { AND: [ownWhere(model, ids), { [name]: others }] } };
}

/**
 * The records that data to write points to. What they are called in the schema counts: a number without a link there,
 * such as email_logs.projectId, isn't seen.
 * @returns {[string, unknown][]} [model, id] for each that belongs to somebody
 * @throws {ValidationError} For data that changes another record than the one it is for
 */
export function linksIn(model, data) {
  if (!isPlain(data)) throw new ValidationError('Data to write is required');
  const refuse = (name) => { throw new ValidationError(`The field "${name}" cannot be written this way`); };
  const links = [];
  const point = (link, name, id) => {
    if (id === null || id === undefined) return;
    if (typeof id === 'object') refuse(name);
    if (hasOwner(link.other) || link.other === 'sub_organizations') links.push([link.other, id]);
    // A person is looked up by the route, by their membership
    else if (OTHER_OWNERS[link.other] === OTHER_OWNERS.user) throw new Error(`req.db can't check the person in ${model}.${name}. Look them up, then use req.db.$raw.${model}.`);
  };
  for (const [name, value] of Object.entries(data)) {
    if (value === undefined) continue;
    const field = fieldOf(model, name);
    if (field.kind === 'object') {
      const [how, ...more] = Object.keys(isPlain(value) ? value : {});
      const key = field.relationToFields?.[0];
      if (more.length > 0 || !key) refuse(name);
      if (how === 'disconnect' && value.disconnect === true) continue;
      if (how !== 'connect' || !isPlain(value.connect) || Object.keys(value.connect).join() !== key || value.connect[key] === undefined) refuse(name);
      point(linkOf(model, name), name, value.connect[key]);
    } else if (isScopedModel(model) && name === tenancyFieldOf(model)) {
      // Whose the record is. Some models have this field without a link in the schema
      if (value === null || typeof value === 'object') refuse(name);
      links.push(['sub_organizations', value]);
    } else {
      const link = [...MODELS.get(model).values()].find(({ relationFromFields }) => relationFromFields?.includes(name));
      if (link) point(linkOf(model, link.name), name, value);
    }
  }
  return links;
}
