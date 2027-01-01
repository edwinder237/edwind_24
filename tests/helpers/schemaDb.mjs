// An in-memory stand-in for the Prisma client that follows the real schema, for tests
// that call route handlers. Tables are plain lists of rows with their scalar fields;
// links between tables, unique keys and defaults come from the generated client's own
// description of prisma/schema.prisma, so a test cannot invent a relation.
//
// It understands what the routes use: where (fields, relations, some/every/none, AND/OR/NOT,
// compound keys), select and include with their own where, _count, sums, orderBy on fields and on those of a linked record, take,
// single-record or many-record writes of scalar fields, and new records made together (create inside
// a create). Anything else throws, so a test
// never passes because a filter was silently ignored.
//
// As the app's shared client (src/lib/prisma/softDelete.js): a question leaves deleted records out unless its `where`
// says something about deletedAt, and a link doesn't.
import { Prisma } from '@prisma/client';

const clientName = (name) => name[0].toLowerCase() + name.slice(1);
const MODELS = new Map(Prisma.dmmf.datamodel.models.map((m) => [clientName(m.name), { ...m, byName: new Map(m.fields.map((f) => [f.name, f])) }]));
const OPERATORS = new Set(['equals', 'in', 'notIn', 'not', 'gt', 'gte', 'lt', 'lte', 'contains', 'startsWith', 'mode']);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const same = (a, b) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : (a ?? null) === (b ?? null));

function fieldOf(model, name) {
  const field = MODELS.get(model).byName.get(name);
  if (!field) throw new Error(`${model} has no field "${name}"`);
  return field;
}

/** A schema default as the database gives it back: a Json default ("[]") is written as text in the schema, read as its value */
const storedDefault = (field) => (field.type === 'Json' && typeof field.default === 'string' ? JSON.parse(field.default) : field.default);

/** Rows as the database stores them: a field that is not given has the schema's fixed value, such as a status "active" */
export function withDefaults(model, rows) {
  const fixed = MODELS.get(model).fields.filter((f) => f.hasDefaultValue && !isObject(f.default)).map((f) => [f.name, storedDefault(f)]);
  return rows.map((row) => ({ ...structuredClone(Object.fromEntries(fixed)), ...row }));
}

/**
 * Gives every field of a row a value that isn't the schema's default, unless the row has such a value already. Then a
 * save that empties a field, or puts it back to what a new record starts with, is seen. Links to other records,
 * isActive and deletedAt stay as they are.
 */
export function fillRow(model, row) {
  const { fields } = MODELS.get(model);
  const links = new Set(fields.flatMap((field) => field.relationFromFields ?? []));
  const value = (field) => ({
    String: `Kept ${field.name}`, Boolean: !field.default, Int: 7, Float: 7.5, Decimal: 7.5, DateTime: new Date('2026-03-04T05:06:00.000Z'), Json: { kept: field.name }
  })[field.type];
  for (const field of fields) {
    if (field.kind === 'object' || field.isId || links.has(field.name) || ['isActive', 'deletedAt'].includes(field.name)) continue;
    const stored = row[field.name] ?? null;
    const isDefault = stored === null || JSON.stringify(stored) === JSON.stringify(field.isList ? [] : storedDefault(field));
    if (!isDefault) continue;
    if (value(field) === undefined) throw new Error(`no value yet for the kind ${field.type}`);
    row[field.name] = field.isList ? [value(field)] : value(field);
  }
  return row;
}

// What PostgreSQL makes of "equal, whatever the capitals": a pattern, in which "_" and "%" are
// wildcards unless a "\" comes first
const ilike = (stored, pattern) => {
  const plain = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const source = pattern.replace(/\\([^])|[^]/g, (found, escaped) => (escaped ? plain(escaped) : { '%': '[^]*', _: '[^]' }[found] ?? plain(found)));
  return new RegExp(`^${source}$`, 'iu').test(stored);
};

function scalarMatches(stored, filter) {
  if (!isObject(filter)) return same(stored, filter);
  const text = (v) => (filter.mode === 'insensitive' ? String(v).toLowerCase() : v);
  return Object.entries(filter).every(([op, wanted]) => {
    if (!OPERATORS.has(op)) throw new Error(`unsupported filter "${op}"`);
    if (wanted === undefined || op === 'mode') return true;
    if (op === 'equals') return filter.mode === 'insensitive' ? ilike(String(stored ?? ''), wanted) : same(stored, wanted);
    // A list in any capitals: compared in small letters, and here "_" and "%" are only themselves
    if (op === 'in') return wanted.some((v) => same(stored === null || stored === undefined ? stored : text(stored), text(v)));
    if (op === 'notIn') return stored !== null && stored !== undefined && !wanted.some((v) => same(stored, v));
    if (op === 'not') return isObject(wanted) ? !scalarMatches(stored, wanted) : !same(stored, wanted);
    if (stored === null || stored === undefined) return false;
    if (op === 'contains') return text(stored).includes(text(wanted));
    if (op === 'startsWith') return text(stored).startsWith(text(wanted));
    return { gt: stored > wanted, gte: stored >= wanted, lt: stored < wanted, lte: stored <= wanted }[op];
  });
}

/**
 * @param {Object<string, Object[]>} tables - Rows per model (client name). Missing tables are empty.
 */
/** A table's links to other tables: [field, the table it points to, the field there] */
export const linksOf = (table) => MODELS.get(table).fields.filter((field) => field.relationFromFields?.length === 1)
  .map((field) => [field.relationFromFields[0], clientName(field.type), field.relationToFields[0]]);

export function createSchemaDb(tables = {}) {
  for (const name of Object.keys(tables)) {
    if (!MODELS.has(name)) throw new Error(`the schema has no model "${name}"`);
    for (const row of tables[name]) for (const key of Object.keys(row)) {
      if (fieldOf(name, key).kind === 'object') throw new Error(`${name}.${key} is a relation: seed its rows in their own table`);
    }
  }
  const read = new Set();
  const rowsOf = (model) => { read.add(model); return (tables[model] ||= []); };
  const writes = [];

  function related(model, row, field) {
    const other = clientName(field.type);
    const [own, their] = field.relationFromFields?.length
      ? [field.relationFromFields, field.relationToFields]
      : (() => {
          const back = MODELS.get(other).fields.find((f) => f.relationName === field.relationName && f.relationFromFields?.length);
          return [back.relationToFields, back.relationFromFields];
        })();
    const found = rowsOf(other).filter((r) => own.every((name, i) => row[name] !== null && row[name] !== undefined && same(row[name], r[their[i]])));
    return field.isList ? found : found[0] || null;
  }

  function matches(model, row, where) {
    return Object.entries(where || {}).every(([key, filter]) => {
      if (filter === undefined) return true;
      if (key === 'AND') return [filter].flat().every((part) => matches(model, row, part));
      if (key === 'OR') return filter.some((part) => matches(model, row, part));
      if (key === 'NOT') return ![filter].flat().some((part) => matches(model, row, part));
      const field = MODELS.get(model).byName.get(key);
      if (!field && isObject(filter)) return Object.entries(filter).every(([name, value]) => fieldOf(model, name) && same(row[name], value)); // compound key
      if (fieldOf(model, key).kind !== 'object') return scalarMatches(row[key], filter);
      const other = clientName(field.type);
      const linked = related(model, row, field);
      if (field.isList) {
        return Object.entries(filter).every(([quantifier, part]) => {
          if (quantifier === 'some') return linked.some((r) => matches(other, r, part));
          if (quantifier === 'every') return linked.every((r) => matches(other, r, part));
          if (quantifier === 'none') return !linked.some((r) => matches(other, r, part));
          throw new Error(`unsupported list filter "${quantifier}" on ${model}.${key}`);
        });
      }
      if (filter === null) return linked === null;
      if ('is' in filter) return filter.is === null ? linked === null : linked !== null && matches(other, linked, filter.is);
      return linked !== null && matches(other, linked, filter);
    });
  }

  function ordered(model, rows, orderBy) {
    const keys = [orderBy ?? []].flat().flatMap((part) => Object.entries(part)).filter(([name, direction]) => fieldOf(model, name).kind !== 'object' || (!fieldOf(model, name).isList && isObject(direction)));
    // By a field of the record it belongs to, such as an attendee by the start of its event
    const valueOf = (row, name, direction) => (fieldOf(model, name).kind === 'object' ? related(model, row, fieldOf(model, name))?.[Object.keys(direction)[0]] : row[name]);
    const isDown = (direction) => (isObject(direction) ? direction.sort ?? Object.values(direction)[0] : direction) === 'desc';
    return [...rows].sort((a, b) => {
      for (const [name, direction] of keys) {
        const [one, other] = [a, b].map((row) => valueOf(row, name, direction));
        if (same(one, other)) continue;
        // As PostgreSQL: an empty one comes last, or first from high to low, or where `nulls` says
        if ((one ?? null) === null || (other ?? null) === null) return (((one ?? null) === null) === ((direction.nulls ?? (isDown(direction) ? 'first' : 'last')) === 'first')) ? -1 : 1;
        return ((one ?? '') > (other ?? '') ? 1 : -1) * (isDown(direction) ? -1 : 1);
      }
      return 0;
    });
  }

  function shaped(model, row, { select, include } = {}) {
    if (select && include) throw new Error('select and include cannot be used together');
    const out = {};
    if (!select) {
      for (const field of MODELS.get(model).fields) if (field.kind !== 'object') out[field.name] = row[field.name] ?? null;
    }
    for (const [key, wanted] of Object.entries(select || include || {})) {
      if (!wanted) continue;
      if (key === '_count') {
        out._count = Object.fromEntries(Object.entries(wanted.select).filter(([, w]) => w).map(([name, w]) => {
          const field = fieldOf(model, name);
          return [name, related(model, row, field).filter((r) => matches(clientName(field.type), r, w.where)).length];
        }));
        continue;
      }
      const field = fieldOf(model, key);
      if (field.kind !== 'object') {
        if (include) throw new Error(`include: ${model}.${key} is not a relation`);
        out[key] = row[key] ?? null;
        continue;
      }
      const options = wanted === true ? {} : wanted;
      const other = clientName(field.type);
      const linked = related(model, row, field);
      if (field.isList) {
        const kept = ordered(other, linked.filter((r) => matches(other, r, options.where)), options.orderBy);
        out[key] = kept.slice(0, options.take ?? kept.length).map((r) => shaped(other, r, options));
      } else {
        // As the real client: a link that may be empty is empty when it doesn't fit, and a needed one can't be asked that
        if (options.where && field.isRequired) throw new Error(`Unknown argument \`where\` on ${model}.${key}, a link that is always there`);
        out[key] = linked && matches(other, linked, options.where) ? shaped(other, linked, options) : null;
      }
    }
    return out;
  }

  function defaults(model) {
    const row = {};
    for (const field of MODELS.get(model).fields) {
      if (!field.hasDefaultValue) continue;
      const value = field.default;
      if (!isObject(value)) row[field.name] = storedDefault(field);
      else if (value.name === 'autoincrement') row[field.name] = Math.max(0, ...rowsOf(model).map((r) => Number(r[field.name]) || 0)) + 1;
      else if (value.name === 'now') row[field.name] = new Date();
      else row[field.name] = `${model}-${rowsOf(model).length + 1}`;
    }
    return row;
  }

  // New records made together with this one, { create: one or many }: those that point at it
  const isCreate = (value) => isObject(value) && Object.keys(value).join() === 'create';
  const isNestedCreate = (field, value) => field.kind === 'object' && !field.relationFromFields?.length && isCreate(value);

  function insertNested(model, row, data) {
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined || !isNestedCreate(fieldOf(model, key), value)) continue;
      const field = fieldOf(model, key);
      const other = clientName(field.type);
      const back = MODELS.get(other).fields.find((f) => f.relationName === field.relationName && f.relationFromFields?.length);
      const link = Object.fromEntries(back.relationFromFields.map((name, i) => [name, row[back.relationToFields[i]]]));
      for (const child of [value.create].flat()) insert(other, { ...child, ...link });
    }
  }

  function assign(model, row, data) {
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      const field = fieldOf(model, key);
      if (isNestedCreate(field, value)) continue; // insertNested, once the parent exists
      if (field.kind === 'object') {
        // the single links routes make: connect by id, disconnect, and a new record that this one points at
        const [name] = field.relationFromFields || [];
        if (name && isCreate(value)) row[name] = insert(clientName(field.type), value.create)[field.relationToFields[0]];
        else if (name && isObject(value) && isObject(value.connect)) row[name] = value.connect[field.relationToFields[0]];
        else if (name && value?.disconnect === true) row[name] = null;
        else throw new Error(`unsupported write through the relation ${model}.${key}`);
      } else if (isObject(value) && field.type !== 'Json') {
        if ('increment' in value) row[key] = (row[key] ?? 0) + value.increment;
        else if ('set' in value) row[key] = value.set;
        else throw new Error(`unsupported value for ${model}.${key}`);
      } else row[key] = value;
    }
    return row;
  }

  /** As the real client: a field marked @updatedAt moves by itself, unless the write sets it */
  let changes = 0;
  function touch(model, row, data) {
    for (const { name, isUpdatedAt } of MODELS.get(model).fields) {
      if (isUpdatedAt && data[name] === undefined) row[name] = new Date(Date.now() + (changes += 1));
    }
  }

  function insert(model, data) {
    const row = assign(model, defaults(model), data);
    const { uniqueFields = [], primaryKey, fields } = MODELS.get(model);
    const keys = [...uniqueFields, ...(primaryKey ? [primaryKey.fields] : []), ...fields.filter((f) => f.isId || f.isUnique).map((f) => [f.name])];
    const taken = keys.find((names) => names.every((n) => row[n] !== null && row[n] !== undefined) && rowsOf(model).some((r) => names.every((n) => same(r[n], row[n]))));
    if (taken) throw Object.assign(new Error(`Unique constraint failed on ${model}`), { code: 'P2002', meta: { modelName: model, target: taken } });
    rowsOf(model).push(row);
    insertNested(model, row, data);
    return row;
  }

  /** As the real client: to point at one row, a unique field can't be null (it can inside AND) */
  function pointsAtOne(model, where) {
    const empty = MODELS.get(model).fields.find((f) => (f.isId || f.isUnique) && where?.[f.name] === null);
    if (empty) throw Object.assign(new Error(`Argument \`${empty.name}\` must not be null`), { name: 'PrismaClientValidationError' });
    // A lookup without an id is refused
    const { fields, uniqueIndexes, primaryKey } = MODELS.get(model);
    const pairs = [...uniqueIndexes, ...(primaryKey ? [primaryKey] : [])].map(({ name, fields: together }) => name ?? together.join('_'));
    const isSaid = Object.entries(where ?? {}).some(([name, value]) => value !== undefined && (pairs.includes(name) || fields.some((f) => f.name === name && (f.isId || f.isUnique))));
    if (!isSaid) throw Object.assign(new Error(`Argument \`where\` of ${model} needs at least one of its unique fields`), { name: 'PrismaClientValidationError' });
    return where;
  }

  function table(model) {
    const find = (where) => rowsOf(model).filter((row) => matches(model, row, where));
    const keepsDeleted = MODELS.get(model).byName.has('deletedAt');
    const ask = (where) => find(keepsDeleted && where?.deletedAt === undefined ? { ...where, deletedAt: null } : where);
    const insertMany = ({ data, skipDuplicates }) => [data].flat().flatMap((one) => {
      try { return [insert(model, one)]; } catch (error) { if (!skipDuplicates || error.code !== 'P2002') throw error; return []; }
    });
    const one = (where) => {
      const row = find(where)[0];
      if (!row) throw Object.assign(new Error(`No ${model} record found`), { code: 'P2025' });
      return row;
    };
    const remove = (rows) => { tables[model] = rowsOf(model).filter((row) => !rows.includes(row)); };
    const wrote = (op, args) => writes.push({ model, op, args });
    const findFirst = async (args = {}) => {
      const row = ordered(model, ask(args.where), args.orderBy)[0];
      return row ? shaped(model, row, args) : null;
    };
    return {
      findFirst,
      findUnique: async (args) => { pointsAtOne(model, args.where); return findFirst(args); },
      findMany: async (args = {}) => {
        const rows = ordered(model, ask(args.where), args.orderBy).slice(args.skip ?? 0);
        return rows.slice(0, args.take ?? rows.length).map((row) => shaped(model, row, args));
      },
      count: async (args = {}) => ask(args.where).length,
      groupBy: async ({ by, where, _count, ...rest }) => {
        if (Object.keys(rest).length || ![undefined, '{"_all":true}'].includes(JSON.stringify(_count))) throw new Error('unsupported groupBy');
        const rows = ask(where);
        const groups = new Map();
        for (const row of rows) {
          const values = by.map((field) => [field, row[field]]);
          const key = JSON.stringify(values);
          if (!groups.has(key)) groups.set(key, { ...Object.fromEntries(values), ...(_count && { _count: { _all: 0 } }) });
          if (_count) groups.get(key)._count._all += 1;
        }
        return [...groups.values()];
      },
      aggregate: async ({ where, ...totals }) => Object.fromEntries(Object.entries(totals).map(([name, fields]) => {
        const rows = ask(where);
        if (name === '_count') return [name, fields === true ? rows.length : Object.fromEntries(Object.keys(fields).map((f) => [f, rows.filter((row) => f === '_all' || (row[f] ?? null) !== null).length]))];
        if (name === '_sum') return [name, Object.fromEntries(Object.keys(fields).map((f) => [f, rows.reduce((sum, row) => ((row[f] ?? null) === null ? sum : (sum ?? 0) + row[f]), null)]))];
        throw new Error(`unsupported total "${name}"`);
      })),
      create: async (args) => { wrote('create', args); return shaped(model, insert(model, args.data), args); },
      createMany: async (args) => { wrote('createMany', args); return { count: insertMany(args).length }; },
      createManyAndReturn: async (args) => { wrote('createManyAndReturn', args); return insertMany(args).map((row) => shaped(model, row, args)); },
      update: async (args) => { const row = one(pointsAtOne(model, args.where)); wrote('update', args); assign(model, row, args.data); touch(model, row, args.data); insertNested(model, row, args.data); return shaped(model, row, args); },
      updateMany: async (args) => { wrote('updateMany', args); const rows = find(args.where); rows.forEach((row) => { assign(model, row, args.data); touch(model, row, args.data); }); return { count: rows.length }; },
      upsert: async (args) => {
        wrote('upsert', args);
        const row = find(pointsAtOne(model, args.where))[0];
        return shaped(model, row ? assign(model, row, args.update) : insert(model, args.create), args);
      },
      delete: async (args) => { const row = one(pointsAtOne(model, args.where)); wrote('delete', args); remove([row]); return shaped(model, row, args); },
      deleteMany: async (args = {}) => { wrote('deleteMany', args); const rows = find(args.where).slice(0, args.limit); remove(rows); return { count: rows.length }; }
    };
  }

  const db = Object.fromEntries([...MODELS.keys()].map((name) => [name, table(name)]));
  // The database's clock. A test can let it differ from the server's: `clock.ahead`, in milliseconds
  const clock = { ahead: 0 };
  db.$queryRaw = async (parts) => {
    if (parts.join('?') !== 'SELECT clock_timestamp() AS "now"') throw new Error(`unsupported query "${parts.join('?')}"`);
    return [{ now: new Date(Date.now() + clock.ahead) }];
  };
  // All or nothing: when a step throws, every table goes back to what it was
  const locks = new Set();
  db.$transaction = async (work) => {
    const before = structuredClone(tables);
    const held = [];
    // The raw queries it knows: a person who is held, and locks that nobody waits for, held until this transaction ends
    const $queryRaw = async (parts, ...values) => {
      const text = parts.join('?');
      if (text === 'SELECT "id" FROM "users" WHERE "id" = ? FOR UPDATE') {
        writes.push({ model: 'user', op: 'hold', args: { where: { id: values[0] } } });
        return rowsOf('user').filter(({ id }) => id === values[0]).map(({ id }) => ({ id }));
      }
      if (text === 'SELECT "id" FROM "sub_organizations" WHERE "organizationId" = ? ORDER BY "id" FOR UPDATE') {
        return rowsOf('sub_organizations').filter((row) => row.organizationId === values[0]).map(({ id }) => ({ id })).sort((a, b) => a.id - b.id);
      }
      if (text === "SELECT set_config('statement_timeout', ?, true), set_config('idle_in_transaction_session_timeout', ?, true), pg_try_advisory_xact_lock(hashtextextended(?, 0)) AS free") {
        const name = values[2];
        const free = !locks.has(name);
        if (free) { locks.add(name); held.push(name); }
        return [{ free }];
      }
      if (text !== 'SELECT set_config(\'statement_timeout\', \'2000\', true), set_config(\'idle_in_transaction_session_timeout\', \'5000\', true), bool_and(pg_try_advisory_xact_lock(hashtextextended(action, 0))) AS free FROM unnest(?::text[]) AS action') throw new Error(`unsupported query "${text}"`);
      const free = values[0].filter((name) => !locks.has(name));
      for (const name of free) { locks.add(name); held.push(name); }
      return [{ free: free.length === values[0].length }];
    };
    // And the two raw commands: a lock that the next one waits for, and a person who is really deleted, with everything
    // that goes with them
    const $executeRaw = async (parts, id, ...more) => {
      if (parts.join('?') === "SELECT set_config('lock_timeout', ?, true), set_config('idle_in_transaction_session_timeout', ?, true), pg_advisory_xact_lock(hashtextextended(?, 0))") {
        const name = more[1];
        for (const end = Date.now() + Number(id); locks.has(name); await new Promise(setImmediate)) {
          if (Date.now() > end) throw Object.assign(new Error('Raw query failed. Code: `55P03`. Message: `ERROR: canceling statement due to lock timeout`'), { code: 'P2010' });
        }
        locks.add(name);
        held.push(name);
        return 1;
      }
      if (parts.join('?') !== 'DELETE FROM "users" WHERE "id" = ?') throw new Error(`unsupported command "${parts.join('?')}"`);
      writes.push({ model: 'user', op: 'really delete', args: { where: { id } } });
      const count = rowsOf('user').length;
      for (const [name, rows] of Object.entries(tables)) tables[name] = rows.filter((row) => (name === 'user' ? row.id !== id : !('userId' in row && row.userId === id)));
      return count - rowsOf('user').length;
    };
    try {
      return typeof work === 'function' ? await work(Object.assign(Object.create(db), { $queryRaw, $executeRaw })) : await Promise.all(work);
    } catch (error) {
      for (const name of Object.keys(tables)) tables[name] = before[name] ?? [];
      throw error;
    } finally {
      for (const name of held) locks.delete(name);
    }
  };
  return { db, tables, writes, read, clock };
}

/** Makes `current().db` the client the app's shared module hands to the routes. Call before importing a route. */
export function useAsSharedClient(current) {
  globalThis.prisma = new Proxy({}, { get: (_, name) => current().db[name] });
}

/** The same database, but call number `at` fails with `error`. `counted.calls` tells how many calls there were. */
export function failingAt(db, at, error, counted = { calls: 0 }) {
  const call = (work) => {
    counted.calls += 1;
    return counted.calls === at ? Promise.reject(error) : work();
  };
  return new Proxy(db, {
    get(client, name) {
      if (name === '$transaction') {
        return (work, options) => call(() => client.$transaction(typeof work === 'function' ? (tx) => work(failingAt(tx, at, error, counted)) : work, options));
      }
      const table = client[name];
      if (table === null || typeof table !== 'object') return table;
      return new Proxy(table, { get: (_, method) => (typeof table[method] === 'function' ? (...args) => call(() => table[method](...args)) : table[method]) });
    }
  });
}

/**
 * What each transaction from now on asks of the database, step by step: [[what, args], …] for each. A write is noted when
 * it is done, some time after it was asked for: what isn't waited for comes too late in here, as it would in the real one.
 */
export function stepsOfTransactions(db) {
  const all = [];
  const real = db.$transaction;
  db.$transaction = (work, options) => real(async (tx) => {
    const steps = [];
    all.push(steps);
    const $queryRaw = async (parts, ...values) => {
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      steps.push([parts.join('?'), values]);
      return tx.$queryRaw(parts, ...values);
    };
    return work(new Proxy(tx, {
      get: (client, model) => (model === '$queryRaw' ? $queryRaw : typeof client[model] !== 'object' ? client[model] : new Proxy(client[model], {
        get: (table, op) => async (args) => {
          if (/^(update|delete|create|upsert)/.test(op)) await new Promise((resolve) => { setTimeout(resolve, 5); });
          steps.push([`${model}.${op}`, args]);
          return table[op](args);
        }
      }))
    }));
  }, options);
  return all;
}
