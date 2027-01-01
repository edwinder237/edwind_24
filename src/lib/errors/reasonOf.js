// A status and a code, or a name: one word, no spaces
const REASON = /^(\d{3} )?[\w.-]{1,60}$/;

/** A reason as a log keeps it. It can be made from input: what isn't a status or one short word is 'unknown' */
export const shortReason = (reason) => (typeof reason === 'string' && REASON.test(reason) ? reason : 'unknown');

/** What a log says of a failure: a status or a code, never the message, which can name a person */
export function reasonOf(error) {
  const reason = [error?.status, error?.rawData?.code ?? error?.code ?? error?.cause?.name].filter(Boolean).join(' ') || error?.name;
  return shortReason(reason);
}
