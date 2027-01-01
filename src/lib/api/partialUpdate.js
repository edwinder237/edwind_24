/**
 * An update saves what was sent, and nothing else. What isn't sent is undefined, and the database leaves such a
 * field as it is. What is sent empty (null or '') is emptied. What a new record starts with is for the routes
 * that create one.
 */
export const isEmpty = (sent) => sent === null || sent === '';

/** A text that may be empty */
export const textToSave = (sent) => (isEmpty(sent) ? null : sent);

/** A yes or a no is never empty: without one it is a no */
export const yesOrNoToSave = (sent) => (isEmpty(sent) ? false : sent);

/** A list: an empty one in place of none */
export const listToSave = (sent) => (isEmpty(sent) ? [] : sent);

/** A field that the database needs, such as a state: sent empty, it stays as it is */
export const neededToSave = (sent) => (isEmpty(sent) ? undefined : sent);
