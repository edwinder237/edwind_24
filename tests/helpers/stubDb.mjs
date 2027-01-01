// A small in-memory stand-in for the Prisma client, for route tests.
// Rows hold their relations as nested objects (e.g. event.project), and
// where clauses are applied the way Prisma would for the shapes the routes use:
// equality, null, { in }, { not }, nested relation objects, AND, OR, NOT.

function matchValue(value, condition) {
  if (condition === null) return value === null || value === undefined;
  if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof Date)) {
    if (Object.keys(condition).length === 0) return true; // deletedAt: {}, whatever it is
    if ('in' in condition || 'not' in condition || 'gte' in condition || 'contains' in condition) {
      if ('in' in condition && !condition.in.includes(value)) return false;
      if ('not' in condition) {
        if (condition.not === null ? value === null || value === undefined : value === condition.not) return false;
      }
      if ('gte' in condition && !(value >= condition.gte)) return false;
      if ('contains' in condition && !(typeof value === 'string' && value.includes(condition.contains))) return false;
      return true;
    }
    // A relation: apply the nested where to the related row
    if (value === null || value === undefined) return false;
    return matches(value, condition);
  }
  return value === condition;
}

export function matches(row, where = {}) {
  for (const [key, condition] of Object.entries(where || {})) {
    if (key === 'AND') {
      if (!condition.every((part) => matches(row, part))) return false;
    } else if (key === 'OR') {
      if (!condition.some((part) => matches(row, part))) return false;
    } else if (key === 'NOT') {
      if ((Array.isArray(condition) ? condition : [condition]).some((part) => matches(row, part))) return false;
    } else if (!matchValue(row[key], condition)) {
      return false;
    }
  }
  return true;
}

// Like Prisma, a field given as undefined is left as it is
function assignDefined(row, data = {}) {
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) row[key] = value;
  }
}

function project(row, select) {
  if (!select) return { ...row };
  const out = {};
  for (const [key, wanted] of Object.entries(select)) {
    if (wanted) out[key] = row[key];
  }
  return out;
}

// Like Prisma, an operation runs when it is awaited (or run by $transaction),
// not when it is called.
function lazy(run) {
  let promise;
  const start = () => (promise ||= Promise.resolve().then(run));
  return {
    then: (onDone, onError) => start().then(onDone, onError),
    catch: (onError) => start().catch(onError),
    finally: (onFinally) => start().finally(onFinally),
  };
}

// The journal of the transaction an operation runs in, if any. Each write
// records how to undo it, so a failed transaction undoes only its own writes.
let arrayTransactionJournal = null;
const RAW_OP = Symbol('raw operation');

const keepRow = (row) => ({ row, copy: { ...row } });
const restoreRow = ({ row, copy }) => {
  for (const key of Object.keys(row)) delete row[key];
  Object.assign(row, copy);
};

export function model(rows, { log } = {}) {
  const record = (op, args) => log?.push({ op, args });
  const ops = {
    findUnique: async (args = {}) => {
      record('findUnique', args);
      const row = rows.find((r) => matches(r, args.where));
      return row ? project(row, args.select) : null;
    },
    findFirst: async (args = {}) => {
      record('findFirst', args);
      const row = rows.find((r) => matches(r, args.where));
      return row ? project(row, args.select) : null;
    },
    findMany: async (args = {}) => {
      record('findMany', args);
      return rows.filter((r) => matches(r, args.where)).map((r) => project(r, args.select));
    },
    count: async (args = {}) => rows.filter((r) => matches(r, args.where)).length,
    update: async (args, journal) => {
      record('update', args);
      const row = rows.find((r) => matches(r, args.where));
      if (!row) {
        const error = new Error('Record to update not found');
        error.code = 'P2025';
        throw error;
      }
      const kept = keepRow(row);
      journal?.push(() => restoreRow(kept));
      assignDefined(row, args.data);
      return project(row, args.select);
    },
    create: async (args, journal) => {
      record('create', args);
      const row = { id: rows.length + 1000, ...args.data };
      rows.push(row);
      journal?.push(() => rows.splice(rows.indexOf(row), 1));
      return { ...row };
    },
    createMany: async (args, journal) => {
      record('createMany', args);
      const added = [];
      for (const data of args.data) {
        const row = { id: rows.length + 1000, ...data };
        rows.push(row);
        added.push(row);
      }
      journal?.push(() => added.forEach((row) => rows.splice(rows.indexOf(row), 1)));
      return { count: added.length };
    },
    updateMany: async (args, journal) => {
      record('updateMany', args);
      const hit = rows.filter((r) => matches(r, args.where));
      const kept = hit.map(keepRow);
      journal?.push(() => kept.forEach(restoreRow));
      for (const row of hit) assignDefined(row, args.data);
      return { count: hit.length };
    },
    deleteMany: async (args = {}, journal) => {
      record('deleteMany', args);
      const removed = [];
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (matches(rows[i], args.where)) removed.push([i, rows.splice(i, 1)[0]]);
      }
      journal?.push(() => removed.reverse().forEach(([i, row]) => rows.splice(i, 0, row)));
      return { count: removed.length };
    },
    delete: async (args, journal) => {
      record('delete', args);
      const index = rows.findIndex((r) => matches(r, args.where));
      if (index === -1) {
        const error = new Error('Record to delete not found');
        error.code = 'P2025';
        throw error;
      }
      const [row] = rows.splice(index, 1);
      journal?.push(() => rows.splice(index, 0, row));
      return row;
    },
  };
  const lazyOps = Object.fromEntries(Object.entries(ops).map(([name, op]) => {
    // An operation in a transaction's list belongs to that transaction
    const lazyOp = (args) => {
      const journal = arrayTransactionJournal;
      return lazy(() => op(args, journal ?? arrayTransactionJournal));
    };
    lazyOp[RAW_OP] = op;
    return [name, lazyOp];
  }));
  return { rows, ...lazyOps };
}

/**
 * A model as a transaction's tx sees it: its writes are recorded in the
 * transaction's journal. An operation a test replaced is used as it is.
 */
function inTransaction(target, journal) {
  return new Proxy(target, {
    get(object, name) {
      const value = object[name];
      if (typeof value === 'function' && value[RAW_OP]) {
        return (args) => lazy(() => value[RAW_OP](args, journal));
      }
      return value;
    },
  });
}

/**
 * $transaction for a stand-in database, all or nothing like Prisma:
 *   - a list of operations, run one after the other;
 *   - a function given tx, a view of the database whose writes belong to
 *     the transaction.
 * If a step fails, the transaction's own writes are undone. Writes made
 * through the database itself (prisma instead of tx) are not, as in a real
 * database, so a route that writes outside its transaction fails its test.
 * A second argument (time limits) is accepted and ignored.
 */
export function transaction(db) {
  return async (arg) => {
    const journal = [];
    try {
      if (typeof arg === 'function') {
        const tx = new Proxy(db, {
          get(object, name) {
            const value = object[name];
            return value && typeof value === 'object' && Array.isArray(value.rows) ? inTransaction(value, journal) : value;
          },
        });
        return await arg(tx);
      }
      const results = [];
      for (const operation of arg) {
        arrayTransactionJournal = journal;
        try {
          results.push(await operation);
        } finally {
          arrayTransactionJournal = null;
        }
      }
      return results;
    } catch (error) {
      for (const undo of journal.reverse()) undo();
      throw error;
    }
  };
}

/** A fake response that records status and JSON body. */
export function makeRes() {
  const res = {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    redirect(to) { this.statusCode = 302; this.headers.Location = to; return this; },
  };
  return res;
}

/**
 * Calls a route method like the wrapper would: an AppError becomes its status.
 */
export async function callRoute(route, method, { query = {}, body = {}, headers = {}, cookies = {}, orgContext } = {}) {
  const res = makeRes();
  try {
    await route[method]({ method, query, body, orgContext, headers, cookies }, res);
  } catch (error) {
    if (!error || typeof error.statusCode !== 'number') throw error;
    res.statusCode = error.statusCode;
    res.body = typeof error.toJSON === 'function' ? error.toJSON() : { error: error.message };
  }
  return res;
}
