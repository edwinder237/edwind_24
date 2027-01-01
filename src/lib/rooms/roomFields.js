import { STAYS, listOf, number, optional, text } from '../api/accepts.js';
import { ValidationError } from '../errors/index.js';

/** What the screen sends of a room. A word that is sent empty becomes the usual one for a new room, and stays for another */
export const ROOM = {
  name: text('The room\'s name'),
  location: optional(text('The location')),
  capacity: optional(number('The capacity', { whole: true })),
  type: optional(text('The type'), { empty: STAYS }),
  roomType: optional(text('The layout'), { empty: STAYS }),
  status: optional(text('The status'), { empty: STAYS }),
  equipment: optional(listOf('The equipment', text('a piece of equipment')), { empty: [] }),
  notes: optional(text('The note', { max: 500 })),
};

/** @returns {Object} What to save of it */
export function roomToSave({ name, capacity, ...rest }) {
  if (!name.trim()) throw new ValidationError('The room\'s name is missing');
  return { ...rest, name: name.trim(), capacity: capacity === undefined ? undefined : capacity || null };
}

export const WITH_RECIPIENT = { training_recipient: { select: { id: true, name: true } } };
