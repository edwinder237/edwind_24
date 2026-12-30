// A small in-memory stand-in for the Prisma client, for route tests.
// Rows hold their relations as nested objects (e.g. event.project), and
// where clauses are applied the way Prisma would for the shapes the routes use:
// equality, null, { in }, { not }, nested relation objects, AND, OR.

function matchValue(value, condition) {
  if (condition === null) return value === null || value === undefined;
  if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof Date)) {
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

export function model(rows, { log } = {}) {
  const record = (op, args) => log?.push({ op, args });
  return {
    rows,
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
    update: async (args) => {
      record('update', args);
      const row = rows.find((r) => matches(r, args.where));
      if (!row) {
        const error = new Error('Record to update not found');
        error.code = 'P2025';
        throw error;
      }
      assignDefined(row, args.data);
      return project(row, args.select);
    },
    create: async (args) => {
      record('create', args);
      const row = { id: rows.length + 1000, ...args.data };
      rows.push(row);
      return { ...row };
    },
    updateMany: async (args) => {
      record('updateMany', args);
      const hit = rows.filter((r) => matches(r, args.where));
      for (const row of hit) assignDefined(row, args.data);
      return { count: hit.length };
    },
    deleteMany: async (args = {}) => {
      record('deleteMany', args);
      let count = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (matches(rows[i], args.where)) {
          rows.splice(i, 1);
          count += 1;
        }
      }
      return { count };
    },
    delete: async (args) => {
      record('delete', args);
      const index = rows.findIndex((r) => matches(r, args.where));
      if (index === -1) {
        const error = new Error('Record to delete not found');
        error.code = 'P2025';
        throw error;
      }
      return rows.splice(index, 1)[0];
    },
  };
}

/**
 * $transaction for a stand-in database: a list of operations, or a function
 * given the database itself.
 */
export function transaction(db) {
  return async (arg) => (typeof arg === 'function' ? arg(db) : Promise.all(arg));
}

/** A fake response that records status and JSON body. */
export function makeRes() {
  const res = {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
  };
  return res;
}

/**
 * Calls a route method like the wrapper would: an AppError becomes its status.
 */
export async function callRoute(route, method, { query = {}, body = {}, orgContext } = {}) {
  const res = makeRes();
  try {
    await route[method]({ method, query, body, orgContext, headers: {}, cookies: {} }, res);
  } catch (error) {
    if (!error || typeof error.statusCode !== 'number') throw error;
    res.statusCode = error.statusCode;
    res.body = typeof error.toJSON === 'function' ? error.toJSON() : { error: error.message };
  }
  return res;
}
