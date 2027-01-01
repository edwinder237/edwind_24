/**
 * A filter for a text that somebody typed, anywhere in a field and in any capitals. In such a question the database
 * reads "_", "%" and "\" as signs of its own: a search for "50%" or "a_b" would find other texts too.
 */
export const holds = (typed) => ({ contains: typed.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' });
