/**
 * Older links: from before the checks, a record can name one of another organization. req.db leaves such a link empty,
 * but its number is still in the record: a session of a course that is another organization's has `course: null` and a
 * `courseId`. What an answer does about it is said here.
 */
import { idFieldOf } from './tenancy.js';

function isEmptied(record, link) {
  if (record[link] === undefined) throw new Error(`Ask for "${link}" to see whose it is`);
  return record[link] === null && (record[idFieldOf(link)] ?? null) !== null;
}

/**
 * @param {Object} record - From req.db, asked for with these links
 * @param {string[]} links
 * @returns {boolean} False when one of them leads to another organization's record
 */
export const leadsToOwn = (record, links) => !links.some((link) => isEmptied(record, link));

/**
 * @param {Object} record - From req.db, asked for with these links
 * @param {string[]} links
 * @returns {Object} Without the number of a record that is another organization's
 */
export const withoutOlderLinks = (record, links) => ({
  ...record,
  ...Object.fromEntries(links.filter((link) => isEmptied(record, link)).map((link) => [idFieldOf(link), null])),
});
