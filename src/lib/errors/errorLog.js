/**
 * What the server logs about a failed request: enough to find the fault,
 * nothing a person typed or is.
 *
 * Logged: the route's pattern (not the filled-in address), the method, the
 * kind of error, its code or status (reasonOf), the model and field NAMES of
 * a database error, and the stack's frames without the message.
 * Never logged: an error's message or values (a database or provider error
 * can hold names, addresses and other values), the request body, the query,
 * cookies or any id of a person.
 *
 * Every fact goes through a pattern with a maximum length, or is left out:
 * a code, a status text or a name can be made from input. Logging never
 * throws: if the facts can't be read, one fixed line is logged.
 */

import { reasonOf } from './reasonOf.js';

const NAME = /^[A-Za-z_][\w.]{0,79}$/;
const KIND = /^[A-Za-z_$][\w$]{0,79}$/;
const CONSTRAINT = /^[\w .()-]{1,120}$/;
const PARAM = /^[A-Za-z_]\w{0,40}$/;
const METHOD = /^[A-Z]{1,10}$/;
// Stripe's id of a request, to find a failed payment at Stripe, and its reason for a declined card
const STRIPE_REQUEST = /^req_[A-Za-z0-9]{1,40}$/;
const DECLINE_CODE = /^[a-z_]{1,40}$/;
/**
 * Our own short reasons for a failure, fixed words that say nothing about a
 * person (RetryableWebhookError's reason). Only these words are logged.
 */
export const OWN_REASONS = Object.freeze(['stripe_request_failed', 'row_changed_meanwhile', 'held_subscription_unknown']);
// A frame as the engine writes it, under the header: "    at fn (place)" or "    at place"
const FRAME = /^ {4}at (\S.{0,300})$/;
// The function's name as code writes it: Object.<anonymous>, async Promise.all, new Foo, a.b [as c]
const FUNCTION = /^(?:async |new )?[\w$.<>[\]]{1,120}(?: \[as [\w$]{1,60}\])?$/;
// A file path or a node: name, with line and column
const PLACE = /^(?:file:\/\/\/|\/|node:)[^\s()]{1,300}:\d+:\d+$/;
const MAX_FRAMES = 8;
const UNREADABLE = 'A failure was logged without its facts: they could not be read';

// A path segment that looks like an id: digits, a uuid, a long generated
// id, or anything with an "@"
const LOOKS_LIKE_ID = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[A-Za-z0-9_-]{20,}|.*@.*)$/i;

/** Where lib/api/accepts.js keeps the query as it was sent: the route gets one with numbers as numbers */
export const QUERY_AS_SENT = Symbol('the query as it was sent');

/**
 * The route's pattern, e.g. /api/participants/[participantId]/tool-access:
 * a segment filled in from the address becomes the name of the route's own
 * part; a segment that matches anything else the caller sent, or looks like
 * an id, becomes :id. The query string is left out, and so are the names
 * in it: the caller chose them.
 */
export function routePatternOf(req) {
  const raw = typeof req?.url === 'string' ? req.url : '';
  const [path, search = ''] = raw.split('#')[0].split('?');
  if (!path) return 'unknown';
  const asked = req?.[QUERY_AS_SENT] ?? req?.query;
  const query = asked && typeof asked === 'object' ? asked : {};
  // The route's own parts: in req.query (Next.js puts them there) but not in the query string
  const sent = new Set(new URLSearchParams(search).keys());
  const matches = (value, decoded) => value === decoded || (Array.isArray(value) && value.includes(decoded));
  const segments = path.split('/').map((segment) => {
    if (!segment) return segment;
    let decoded = segment;
    try { decoded = decodeURIComponent(segment); } catch { /* keep as is */ }
    const part = Object.entries(query).find(([, value]) => matches(value, decoded));
    if (part) return !sent.has(part[0]) && PARAM.test(part[0]) ? `[${part[0]}]` : ':id';
    return LOOKS_LIKE_ID.test(decoded) ? ':id' : segment;
  });
  return segments.join('/').slice(0, 200);
}

/** The header the engine writes at the top of a stack: name and message. */
function headerOf(error) {
  const name = error.name === undefined ? 'Error' : String(error.name);
  const message = error.message === undefined ? '' : String(error.message);
  if (!name) return message;
  if (!message) return name;
  return `${name}: ${message}`;
}

/** A frame's text without its indent, if its place is a file path or a node: name. */
function frameOf(text) {
  const call = text.match(/^(.+) \((.+)\)$/);
  if (call) return FUNCTION.test(call[1]) && PLACE.test(call[2]) ? `at ${text}` : null;
  return PLACE.test(text.replace(/^async /, '')) ? `at ${text}` : null;
}

/**
 * The stack's frames only. The header (name and message, which can run over
 * several lines) is cut off as a whole; what follows is read while it is in
 * the engine's frame form, and a frame whose place isn't a file path or a
 * node: name (a library can add lines like frames, with values) is left
 * out. A stack whose header isn't exactly the error's own (a library wrote
 * it, or the message changed) gives no frames.
 */
export function stackWithoutMessage(error) {
  const stack = typeof error?.stack === 'string' ? error.stack : '';
  if (!stack) return [];
  const header = headerOf(error);
  if (!stack.startsWith(`${header}\n`)) return [];
  const frames = [];
  for (const line of stack.slice(header.length + 1).split('\n')) {
    const form = line.match(FRAME);
    if (!form || frames.length === MAX_FRAMES) break;
    const frame = frameOf(form[1]);
    if (frame) frames.push(frame);
  }
  return frames;
}

/** The value if it fits the pattern, otherwise the fallback. */
const fits = (value, pattern, fallback) => (typeof value === 'string' && pattern.test(value) ? value : fallback);

/** Stripe's request id and decline code, and our own fixed reason, when they fit. */
function providerFacts(error) {
  const facts = {};
  const requestId = fits(error?.requestId, STRIPE_REQUEST, undefined);
  const declineCode = fits(error?.decline_code, DECLINE_CODE, undefined);
  if (requestId) facts.requestId = requestId;
  if (declineCode) facts.declineCode = declineCode;
  if (OWN_REASONS.includes(error?.reason)) facts.detail = error.reason;
  return facts;
}

/** Model and field names of a database error, never its values. */
function databaseNames(error) {
  const meta = error?.meta && typeof error.meta === 'object' ? error.meta : {};
  const names = {};
  if (typeof meta.modelName === 'string' && NAME.test(meta.modelName)) names.model = meta.modelName;
  const targets = [meta.target, meta.field_name].flat().filter((name) => typeof name === 'string' && CONSTRAINT.test(name));
  if (targets.length > 0) names.fields = targets.slice(0, 10);
  return names;
}

/**
 * The facts of a failure, safe to log.
 * @param {unknown} error
 * @param {Object} [req] - The request (only its method, address pattern and route parts are read)
 */
export function errorFacts(error, req) {
  const status = Number.isInteger(error?.statusCode) ? error.statusCode : Number.isInteger(error?.status) ? error.status : undefined;
  return {
    route: routePatternOf(req),
    method: fits(req?.method, METHOD, undefined),
    kind: error && typeof error === 'object' ? fits(error.constructor?.name, KIND, 'unknown') : typeof error,
    reason: reasonOf(error),
    ...(status ? { status } : {}),
    ...databaseNames(error),
    ...providerFacts(error),
    stack: stackWithoutMessage(error),
  };
}

/** Logs a failure with its facts only. Never throws. */
export function logFailure(label, error, req) {
  try {
    console.error(label, errorFacts(error, req));
  } catch {
    console.error(UNREADABLE);
  }
}
