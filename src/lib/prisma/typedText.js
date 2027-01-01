/**
 * Filters for a text that somebody typed, in any capitals. In such a question the database reads "_", "%" and "\" as
 * signs of its own, also when it asks for the whole text: "50%" or "a_b" would find other texts too.
 */
const asTyped = (typed) => typed.replace(/[\\%_]/g, '\\$&');

/** The text anywhere in the field */
export const holds = (typed) => ({ contains: asTyped(typed), mode: 'insensitive' });

/** The text is the whole field */
export const equalTo = (typed) => ({ equals: asTyped(typed), mode: 'insensitive' });
