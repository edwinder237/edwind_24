import { ValidationError } from '../errors/index.js';
import { isTaken } from '../users/newUsers.js';

/** An address is for one instructor only. Whose it is isn't told: always the same words, and only after the attempt */
export const ADDRESS_REFUSED = 'This email can\'t be used for an instructor here. Use another one.';

/** Runs what writes an instructor, with that answer when the database refuses the address */
export async function withAddress(write) {
  try {
    return await write();
  } catch (error) {
    if (isTaken(error, 'email')) throw new ValidationError(ADDRESS_REFUSED);
    throw error;
  }
}
