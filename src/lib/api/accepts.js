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
    this.name = 'DoesNotFit';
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

/** What a record goes by when it has no number: people, users. Letters, digits, - and _ */
export const key = (what) => ({
  what,
  read(value) {
    if (typeof value !== 'string' || !/^[\w-]{1,64}$/.test(value)) throw new DoesNotFit('not a key', 'can\'t be read');
    return value;
  },
});

/** A kind that is found in what was sent: foundIn(key('a person'), (sent) => sent.participant.id) */
export const foundIn = (kind, find) => ({ ...kind, read: (value, ...rest) => kind.read(find(value), ...rest) });

/** The number of a record, on its own or in the record itself: a window sends the people it lets somebody choose */
export const idOf = (what) => foundIn(id(what), (value) => (isRecord(value) ? value.id : value));

const DIGITS = /^-?\d{1,15}(\.\d+)?$/;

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

/** A text without the spaces around it. Only spaces: it is missing */
export const trimmed = (kind) => ({
  ...kind,
  read(value, ...rest) {
    const words = kind.read(value, ...rest).trim();
    if (words === '') throw new DoesNotFit('missing', 'is missing');
    return words;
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

/**
 * A list of one kind: listOf('The list of modules', id('a module\'s number')). `filled`: with at least one.
 * `inAddress`: for a filter in the address, where a list of one comes as that one, and an empty text is none
 */
export const listOf = (what, kind, { max = 500, filled = false, inAddress = false } = {}) => ({
  what,
  read(sent, dropped, path) {
    const value = inAddress ? [sent].flat().filter((one) => one !== '') : sent;
    if (!Array.isArray(value)) throw new DoesNotFit('not a list', 'can\'t be read');
    if (value.length > max) throw new DoesNotFit('too many', `has more than ${max} in it`);
    if (filled && value.length === 0) throw new DoesNotFit('empty', 'is empty');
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

/** A record that somebody filled in. What is wrong is said of its fields, and of all of them: 'The first name is missing' */
export const formOf = (what, fields) => ({
  what,
  read(value, dropped, path) {
    if (!isRecord(value)) throw new DoesNotFit('not a record', 'can\'t be read');
    const { values, wrong } = readAll(fields, value, dropped, `${path}.`);
    if (wrong.length > 0) throw Object.assign(new DoesNotFit(wrong[0].reason), { says: sentence(wrong) });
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

/** null on purpose, for "none of them": out of every group, no role. Left out or '' is a mistake, and refused */
export const orNone = (kind) => ({ ...kind, mayBeNone: true });

/** May be left out, and then it stays as it is. Sent empty it is missing: a record can't be without its title */
export const orStays = (kind) => ({ ...kind, mayBeLeftOut: true });

// ==============================|| READING A REQUEST ||============================== //

/** In place of a value that is in the address in two ways */
const TWICE = Symbol('there twice');

/** One value: { value }, or { wrong } with the reason and the sentence */
function readOne(kind, sent, dropped, path) {
  if (sent === TWICE) return { wrong: { reason: 'there twice', says: `${kind.what} is there twice` } };
  if (sent === null && kind.mayBeNone) return { value: null };
  if (sent === undefined && kind.mayBeLeftOut) return { value: undefined };
  if (sent === undefined || sent === null || sent === '') {
    if (!kind.mayBeEmpty) return { wrong: { reason: 'missing', says: `${kind.what} is missing` } };
    return { value: sent === undefined || kind.empty === STAYS ? undefined : kind.empty };
  }
  try {
    return { value: kind.read(sent, dropped, path) };
  } catch (error) {
    if (!(error instanceof DoesNotFit)) throw error;
    return { wrong: { reason: error.reason, says: error.says ?? `${kind.what} ${error.message}` } };
  }
}

const sentence = (wrong) => wrong.map(({ says }) => says).join('. ');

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

/**
 * The fields of one record of a list, for a route that saves or refuses each of them alone.
 * @returns {{ values?: Object, says?: string }} What was read, or what is wrong with it
 */
export function readFields(fields, record) {
  const { values, wrong } = readAll(fields, record, new Set(), '');
  return wrong.length > 0 ? { says: sentence(wrong) } : { values };
}

/**
 * What is asked of every object, and is no field: by JSON.stringify and await, and by Prisma, which looks whether a value
 * for a JSON column is one of its own or a decimal number
 */
const ASKED_OF_EVERYTHING = ['toJSON', 'then', '$type', '__prismaRawParameters__', 'toStringTag', 's'];

/** In development and in the tests: a route that reads a field it didn't declare fails, with the field's name */
const tellsOnOthers = (values, fields, path) => new Proxy(values, {
  get(target, name) {
    if (typeof name === 'string' && !Object.hasOwn(fields, name) && !(name in Object.prototype) && !ASKED_OF_EVERYTHING.includes(name)) {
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

/** Axios writes a list in the address as `name[]`. With a `name` next to it, nobody can say which of the two counts */
const withoutBrackets = (query) => Object.fromEntries(Object.entries(query ?? {}).map(([name, value]) => {
  const plain = name.replace(/\[\]$/, '');
  return [plain, Object.hasOwn(query, plain) && Object.hasOwn(query, `${plain}[]`) ? TWICE : value];
}));

/**
 * @param {{ query?: Object, body?: Object, onlyLogs?: boolean }} rules
 * @param {Object} req - Its query and body are replaced by what was read
 * @throws {ValidationError}
 */
export function readRequest(rules, req) {
  const dropped = new Set();
  const query = readAll(rules.query ?? {}, withoutBrackets(req.query), dropped, '');
  const body = readAll(rules.body ?? {}, req.body, dropped, '');
  const wrong = [...query.wrong, ...body.wrong];
  const route = `${req.method} ${routePatternOf(req)}`;

  if (rules.onlyLogs) {
    if (wrong.length > 0) console.warn('A request differs from what the route accepts', { route, fields: wrong.map(({ field, reason }) => `${field}: ${reason}`), others: dropped.size });
    return;
  }
  if (!inProduction()) sayDropped(route, dropped);
  if (wrong.length > 0) {
    throw new ValidationError(sentence(wrong), { fields: Object.fromEntries(wrong.map(({ field, says }) => [field, says])) });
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
