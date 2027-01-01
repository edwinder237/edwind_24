/**
 * The roles of participants and the tools of a sub-organization are only switched off when somebody deletes them, and
 * the database gives each name once in a sub-organization. So a name that a deleted one has isn't free: adding it again
 * brings that one back, with what was typed now, and another one can't be renamed to it.
 *
 * What hangs on it was there all along: the courses of a role, and people's logins for a tool with the tool's name,
 * which are deleted on their own. Bringing it back changes none of them.
 */
import { ConflictError } from '../errors/index.js';

/** The answer when something is renamed to the name of a deleted one. Two are never made into one */
export const nameOfDeleted = (what) => `A deleted ${what} has this name. Choose another name, or add a new ${what} with this name to bring the deleted one back.`;

/**
 * @param {Object} table - The table in req.db, which finds and changes the caller's own ones only
 * @param {{ id: number }} deleted - The deleted one that has the name
 * @param {Object} typed - What was typed now: everything that the form asks for
 * @param {string} taken - The answer when somebody else brought it back at the same moment
 */
export async function bringBack(table, deleted, typed, taken) {
  const { count } = await table.updateMany({ where: { id: deleted.id, isActive: false }, data: { ...typed, isActive: true } });
  if (count === 0) throw new ConflictError(taken);
}
