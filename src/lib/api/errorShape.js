/**
 * The one shape of every answer that says no (a status of 400 or higher):
 *
 *   {
 *     error:    'Course not found',   // always: why not, in words a person may read
 *     code:     'NOT_FOUND',          // always: the kind of refusal, for code to act on
 *     message:  '...',                // only where there is more to say than `error` does
 *     details:  ...,                  // only where the route gives them
 *   }
 *
 * A screen shows `message || error`, and decides by `code` or by the status, never by the words.
 *
 * A route says no by throwing one of the classes of lib/errors, or with
 * res.status(4xx).json({ error }). createHandler fills in what is missing, so that the
 * routes that still answer with `message` alone have the same shape. It only adds: a field
 * the route gave stays as it is, and so do the status and every other field.
 */

// The codes of lib/errors. A route that means something narrower gives its own code
const CODES = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  429: 'RATE_LIMIT_EXCEEDED',
  500: 'INTERNAL_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
};

const codeOf = (status) => CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_REFUSED');

const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * @param {number} status
 * @param {*} body - What the route answers
 * @returns {*} The same body for a yes, or for something that is not an object; else a copy in the one shape
 */
export function inOneShape(status, body) {
  if (!(status >= 400) || !isPlainObject(body)) return body;

  const shaped = { ...body };
  if (shaped.error === undefined && typeof shaped.message === 'string') shaped.error = shaped.message;
  if (shaped.code === undefined) shaped.code = codeOf(status);
  return shaped;
}

/**
 * Whatever this handler says no with has the one shape.
 *
 * @param {Function} handler - Next.js API route handler
 * @returns {Function}
 */
export function withOneErrorShape(handler) {
  return (req, res) => {
    const json = res.json;
    res.json = (body) => json.call(res, inOneShape(res.statusCode, body));
    return handler(req, res);
  };
}
