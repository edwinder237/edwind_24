/**
 * Field lists for records that travel to the browser inside other records.
 *
 * A route that includes a related user or organisation names the fields it
 * sends, with one of these lists, instead of sending the whole row. A user
 * row holds sign-in details and an organisation row holds internal notes;
 * neither belongs in an answer about something else.
 *
 * This module has no imports, so unit tests read it directly.
 */

/** The person a record belongs to or was made by: who it is, nothing more. */
export const PERSON_SUMMARY_FIELDS = Object.freeze({
  id: true,
  name: true
});

/** The organisation a record sits under: which one, nothing more. */
export const ORGANIZATION_SUMMARY_FIELDS = Object.freeze({
  id: true,
  title: true
});

/** User fields that never leave the server inside another record. */
export const USER_FIELDS_NEVER_SENT = Object.freeze(['password', 'workos_user_id']);

/** Who recorded, changed or linked something: account ids, kept for the server. No screen uses them. */
export const RECORDER_ID_FIELDS = Object.freeze(['createdBy', 'updatedBy', 'assignedBy']);

/**
 * An answer without the recorder ids, at any depth. Only lists and plain records are copied.
 * Anything else (a date, a decimal, bytes) is passed on untouched: a copy would lose what it is.
 */
export function withoutRecorderIds(value) {
  if (Array.isArray(value)) return value.map(withoutRecorderIds);
  if (value === null || typeof value !== 'object') return value;
  const kind = Object.getPrototypeOf(value);
  if (kind !== Object.prototype && kind !== null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([field]) => !RECORDER_ID_FIELDS.includes(field))
      .map(([field, inner]) => [field, withoutRecorderIds(inner)])
  );
}
