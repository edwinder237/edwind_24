// A status and a code, or a name: one word, no spaces
const REASON = /^(\d{3} )?[\w.-]{1,60}$/;

/**
 * What a log says of a failure: a status or a code, never the message, which can name a person. A code or a name can be
 * made from input too: what isn't one short word is 'unknown'
 */
export function reasonOf(error) {
  const reason = [error?.status, error?.rawData?.code ?? error?.code ?? error?.cause?.name].filter(Boolean).join(' ') || error?.name;
  return typeof reason === 'string' && REASON.test(reason) ? reason : 'unknown';
}
