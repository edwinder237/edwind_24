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
 * Server only: it builds on reasonOf, which lives with the sign-in code.
 */

import { reasonOf } from '../users/newUsers.js';

const NAME = /^[A-Za-z_][\w.]{0,79}$/;
const CONSTRAINT = /^[\w .()-]{1,120}$/;
const MAX_FRAMES = 8;

// A path segment that looks like an id: digits, a uuid, a long generated
// id, or anything with an "@"
const LOOKS_LIKE_ID = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[A-Za-z0-9_-]{20,}|.*@.*)$/i;

/**
 * The route's pattern, e.g. /api/participants/[participantId]/tool-access:
 * a segment filled in from the address becomes the name of its part
 * (from req.query, as Next.js gives it), anything else that looks like an
 * id becomes :id; the query string is left out.
 */
export function routePatternOf(req) {
  const raw = typeof req?.url === 'string' ? req.url : '';
  const path = raw.split('?')[0].split('#')[0];
  if (!path) return 'unknown';
  const query = req?.query && typeof req.query === 'object' ? req.query : {};
  const segments = path.split('/').map((segment) => {
    if (!segment) return segment;
    let decoded = segment;
    try { decoded = decodeURIComponent(segment); } catch { /* keep as is */ }
    const part = Object.entries(query).find(([, value]) => value === decoded || (Array.isArray(value) && value.includes(decoded)));
    if (part) return `[${part[0]}]`;
    return LOOKS_LIKE_ID.test(decoded) ? ':id' : segment;
  });
  return segments.join('/').slice(0, 200);
}

/** The stack's frames only: the first lines of a stack repeat the message. */
export function stackWithoutMessage(error) {
  const stack = typeof error?.stack === 'string' ? error.stack : '';
  return stack
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, MAX_FRAMES);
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
    method: typeof req?.method === 'string' ? req.method.slice(0, 10) : undefined,
    kind: (error && typeof error === 'object' && error.constructor?.name) || typeof error,
    reason: reasonOf(error),
    ...(status ? { status } : {}),
    ...databaseNames(error),
    stack: stackWithoutMessage(error),
  };
}

/** Logs a failure with its facts only. */
export function logFailure(label, error, req) {
  console.error(label, errorFacts(error, req));
}
