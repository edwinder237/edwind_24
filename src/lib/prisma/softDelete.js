/**
 * Deleted records stay in the database, marked with `deletedAt`. The shared client (lib/prisma.js) sees to it, for
 * every model that has this field:
 *
 * - `delete` and `deleteMany` mark the record, and switch it off where it has `isActive`.
 * - A question for records leaves the marked ones out, unless its `where` says something about `deletedAt` itself:
 *   `{ deletedAt: { not: null } }` finds the deleted ones, `{ deletedAt: {} }` all of them.
 * - Not for links: the events of a project that is asked for with its events contain deleted ones, and `update`,
 *   `updateMany` and `upsert` reach them too. Say `deletedAt: null` there.
 *
 * It is an extension of the client: Prisma 6.14.0 took out the older way, `$use`.
 */
import { Prisma } from '@prisma/client';

const FIELDS = new Map(Prisma.dmmf.datamodel.models.map(({ name, fields }) => [name, new Set(fields.map((field) => field.name))]));
const clientName = (name) => name[0].toLowerCase() + name.slice(1);

/** The models whose deleted records stay, as the schema calls them */
export const MARKED_MODELS = Object.freeze([...FIELDS.keys()].filter((name) => FIELDS.get(name).has('deletedAt')));

/** The ways to ask that change nothing */
export const READS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy']);

const marked = (model) => ({ deletedAt: new Date(), ...(FIELDS.get(model).has('isActive') && { isActive: false }) });

/** `this` is the model as it was asked for, in a transaction the transaction's */
const markInstead = (model) => ({
  delete(args) {
    return Prisma.getExtensionContext(this).update({ ...args, data: marked(model) });
  },
  deleteMany(args) {
    return Prisma.getExtensionContext(this).updateMany({ ...args, data: marked(model) });
  },
});

export const keepDeletedRecords = Prisma.defineExtension({
  name: 'keepDeletedRecords',
  model: Object.fromEntries(MARKED_MODELS.map((model) => [clientName(model), markInstead(model)])),
  query: Object.fromEntries(MARKED_MODELS.map((model) => [clientName(model), {
    $allOperations({ operation, args, query }) {
      if (!READS.has(operation) || args?.where?.deletedAt !== undefined) return query(args);
      return query({ ...args, where: { ...args?.where, deletedAt: null } });
    },
  }])),
});
