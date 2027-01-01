/**
 * What a route accepts. A route names its fields in createHandler, and gets only those, checked, each as what
 * it is: a number as a number, a day as a Date.
 *
 *   export default createHandler({
 *     accepts: {
 *       PUT: {
 *         query: { id: id('The room\'s number') },                // also the parts of the address: [id].js
 *         body: {
 *           name: text('The name'),                               // needed
 *           capacity: optional(number('The number of places')),   // may be left out
 *         },
 *       },
 *     },
 *     PUT: async (req, res) => { const { name, capacity } = req.body; ... },
 *   });
 *
 * - Not sent: the field is undefined, and Prisma leaves it as it is.
 * - Sent empty (null or ''): null, or what `optional` says. A needed one is missing then.
 * - Wrong: a 400 before the route does anything, { error, code, details: { fields: { capacity: 'The number of
 *   places isn\'t a number' } } }, with every wrong field at once and never with the value.
 * - Not declared: it doesn't reach the route. Many screens send a whole record, so that is no reason to refuse.
 *   Development and the tests say which ones they were, and there a route that reads one fails.
 *
 * What needs the database (is it there, is it the organization's own) stays in the route.
 * For a route whose callers can't be read in the code: `onlyLogs: true` next to `query` and `body`. Then nothing
 * is refused or changed, and the log says which fields differ.
 */
import { toId } from '../calendar/eventLinks.js';
import { ValidationError } from '../errors/index.js';
import { QUERY_AS_SENT, routePatternOf } from '../errors/errorLog.js';
import { LARGEST, dayOf } from './requestFields.js';

const inProduction = () => process.env.NODE_ENV === 'production';

/** Why a value doesn't fit: a word for the log, and the end of a sentence for the person */
class DoesNotFit extends Error {
  constructor(reason, says) {
    super(says);
    this.reason = reason;
  }
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// ==============================|| THE KINDS ||============================== //
// Each has `what`, its name in a sentence ('The title'), and `read`, which gives the value or throws DoesNotFit

/** The number of a record */
export const id = (what) => ({
  what,
  read(value) {
    const number = toId(value);
    if (number === null) throw new DoesNotFit('not a number', 'isn\'t a number');
    if (number > LARGEST) throw new DoesNotFit('out of range', 'is too large');
    return number;
  },
});

const DIGITS = /^-?\d{1,15}(\.\d+)?$/;

/** The same, sent on its own or as the record that has it: a window sends the people it lets somebody choose */
export const idOf = (what) => ({ what, read: (value) => id(what).read(isRecord(value) ? value.id : value) });

/** An amount, as a number or written in digits. `whole`: without what is behind the point */
export const number = (what, { min = -Infinity, max = Infinity, whole = false } = {}) => ({
  what,
  read(value) {
    const amount = typeof value === 'string' && DIGITS.test(value) ? Number(value) : value;
    if (typeof amount !== 'number') throw new DoesNotFit('not a number', 'isn\'t a number');
    if (Math.abs(amount) > LARGEST) throw new DoesNotFit('out of range', amount > 0 ? 'is too large' : 'is too small');
    if (amount < min) throw new DoesNotFit('out of range', `is lower than ${min}`);
    if (amount > max) throw new DoesNotFit('out of range', `is higher than ${max}`);
    return whole ? Math.trunc(amount) : amount;
  },
});

/** The most characters of a text: of a line, and of one that people write at length */
const LINE = 10_000;
export const LONG = 100_000;

/** A text, as it was sent */
export const text = (what, { max = LINE } = {}) => ({
  what,
  read(value) {
    // The database can't keep the character 0, nor half a character (an emoji that was cut in two)
    if (typeof value !== 'string' || value.includes('\0') || !value.isWellFormed()) throw new DoesNotFit('not a text', 'can\'t be read');
    if (value.length > max) throw new DoesNotFit('too long', `is longer than ${max} characters`);
    return value;
  },
});

/** One of a few words: oneOf('The level', ['Beginner', 'Advanced']) */
export const oneOf = (what, words) => ({
  what,
  read(value) {
    if (!words.includes(value)) throw new DoesNotFit('not one of them', `isn't one of: ${words.join(', ')}`);
    return value;
  },
});

const YES_OR_NO = new Map([[true, true], ['true', true], [false, false], ['false', false]]);

export const yesNo = (what) => ({
  what,
  read(value) {
    if (!YES_OR_NO.has(value)) throw new DoesNotFit('not a yes or a no', 'isn\'t a yes or a no');
    return YES_OR_NO.get(value);
  },
});

/** A day (2026-12-31) or a moment with its time zone, as a Date. `anyYear`: also outside 2000 to 2099 */
export const day = (what, { anyYear = false } = {}) => ({
  what,
  read(value) {
    const date = dayOf(value, { anyYear });
    if (date === null) throw new DoesNotFit('not a day', 'can\'t be read');
    return date;
  },
});

/** A list of one kind: listOf('The list of modules', id('a module\'s number')) */
export const listOf = (what, kind, { max = 500 } = {}) => ({
  what,
  read(value, dropped, path) {
    if (!Array.isArray(value)) throw new DoesNotFit('not a list', 'can\'t be read');
    if (value.length > max) throw new DoesNotFit('too many', `has more than ${max} in it`);
    return value.map((one) => {
      const { value: read, wrong } = readOne(kind, one, dropped, path);
      if (wrong) throw new DoesNotFit(wrong.reason, `can't be read: ${wrong.says}`);
      return read;
    });
  },
});

/** A record with fields of its own: recordOf('The module', { id: id('its number') }) */
export const recordOf = (what, fields) => ({
  what,
  read(value, dropped, path) {
    if (!isRecord(value)) throw new DoesNotFit('not a record', 'can\'t be read');
    const { values, wrong } = readAll(fields, value, dropped, `${path}.`);
    if (wrong.length > 0) throw new DoesNotFit(wrong[0].reason, `can't be read: ${wrong[0].says}`);
    return values;
  },
});

/** How JSON writes what the database can't keep: the character 0, and half a character. Not the same letters typed as a text */
const CANT_BE_KEPT = /(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f])/;

/**
 * A record with any fields, kept whole: what an editor made of a text. `max`: its characters, written as JSON. Without
 * one it is as long as a request can be
 */
export const anyRecord = (what, { max = 1_000_000 } = {}) => ({
  what,
  read(value) {
    if (!isRecord(value)) throw new DoesNotFit('not a record', 'can\'t be read');
    const written = JSON.stringify(value);
    if (written.length > max) throw new DoesNotFit('too long', `is longer than ${max} characters`);
    if (CANT_BE_KEPT.test(written)) throw new DoesNotFit('not a text', 'can\'t be read');
    return value;
  },
});

/** For `empty`: the field stays as it is, for what the database can't do without */
export const STAYS = Symbol('stays as it is');

/**
 * May be left out.
 * @param {Object} kind
 * @param {{ empty?: * }} [options] - What it becomes when it is sent empty: null, false for a yes or a no that the
 *   database needs, [] for such a list, or STAYS
 */
export const optional = (kind, { empty = null } = {}) => ({ ...kind, mayBeEmpty: true, empty });

// ==============================|| READING A REQUEST ||============================== //

/** One value: { value }, or { wrong } with the reason and the sentence */
function readOne(kind, sent, dropped, path) {
  if (sent === undefined || sent === null || sent === '') {
    if (!kind.mayBeEmpty) return { wrong: { reason: 'missing', says: `${kind.what} is missing` } };
    return { value: sent === undefined || kind.empty === STAYS ? undefined : kind.empty };
  }
  try {
    return { value: kind.read(sent, dropped, path) };
  } catch (error) {
    if (!(error instanceof DoesNotFit)) throw error;
    return { wrong: { reason: error.reason, says: `${kind.what} ${error.message}` } };
  }
}

/** Every declared field of a record. The names of the others go into `dropped` */
function readAll(fields, sent, dropped, path) {
  const record = isRecord(sent) ? sent : {};
  const values = {};
  const wrong = [];
  for (const [name, kind] of Object.entries(fields)) {
    const one = readOne(kind, Object.hasOwn(record, name) ? record[name] : undefined, dropped, `${path}${name}`);
    if (one.wrong) wrong.push({ field: name, ...one.wrong });
    else if (one.value !== undefined) values[name] = one.value;
  }
  for (const name of Object.keys(record)) if (!Object.hasOwn(fields, name)) dropped.add(`${path}${name}`);
  return { values: inProduction() ? values : tellsOnOthers(values, fields, path), wrong };
}

/** In development and in the tests: a route that reads a field it didn't declare fails, with the field's name */
const tellsOnOthers = (values, fields, path) => new Proxy(values, {
  get(target, name) {
    // What every object has, and what JSON.stringify and await look for, is no field
    if (typeof name === 'string' && !Object.hasOwn(fields, name) && !(name in Object.prototype) && !['toJSON', 'then'].includes(name)) {
      throw new Error(`The route reads "${path}${name}", which it doesn't declare in accepts`);
    }
    return Reflect.get(target, name);
  },
});

/** Each line only once: a screen sends the same fields every time */
const said = new Set();
function sayDropped(route, dropped) {
  const line = `${route} doesn't accept, and didn't get: ${[...dropped].join(', ')}`;
  if (dropped.size === 0 || said.has(line)) return;
  said.add(line);
  console.warn(line);
}

/**
 * @param {{ query?: Object, body?: Object, onlyLogs?: boolean }} rules
 * @param {Object} req - Its query and body are replaced by what was read
 * @throws {ValidationError}
 */
export function readRequest(rules, req) {
  const dropped = new Set();
  const query = readAll(rules.query ?? {}, req.query, dropped, '');
  const body = readAll(rules.body ?? {}, req.body, dropped, '');
  const wrong = [...query.wrong, ...body.wrong];
  const route = `${req.method} ${routePatternOf(req)}`;

  if (rules.onlyLogs) {
    if (wrong.length > 0) console.warn('A request differs from what the route accepts', { route, fields: wrong.map(({ field, reason }) => `${field}: ${reason}`), others: dropped.size });
    return;
  }
  if (!inProduction()) sayDropped(route, dropped);
  if (wrong.length > 0) {
    throw new ValidationError(wrong.map(({ says }) => says).join('. '), { fields: Object.fromEntries(wrong.map(({ field, says }) => [field, says])) });
  }
  req[QUERY_AS_SENT] = req.query;
  req.query = query.values;
  req.body = body.values;
}

/** The route's handler with the check in front of it */
export const accepting = (rules, handler) => (rules ? (req, res) => {
  readRequest(rules, req);
  return handler(req, res);
} : handler);
