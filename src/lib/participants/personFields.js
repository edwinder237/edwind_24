/**
 * What is accepted of a person: in the form that adds them, in a row of an import, and when they are changed.
 * profilePrefs and credentials aren't: nothing reads them, and the forms only filled them in.
 */
import { ValidationError } from '../errors/index.js';
import { LONG, STAYS, foundIn, id, idOf, key, optional, recordOf, text, trimmed } from '../api/accepts.js';

/** The names of a person's texts in a sentence, and the most characters that one may be changed to */
const TEXTS = {
  firstName: ['The first name', 100],
  lastName: ['The last name', 100],
  email: ['The email address', 255],
  derpartement: ['The department', 100],
  tag: ['The tag', 100],
  notes: ['The note', 5000],
  participantStatus: ['The status', 50],
  participantType: ['The type', 50],
  externalId: ['The external ID', 100]
};
const said = (field, options) => text(TEXTS[field][0], options);

/** Who somebody is can't be empty */
const WHO = { firstName: trimmed(said('firstName')), lastName: trimmed(said('lastName')), email: trimmed(said('email')) };

/** A person who is typed into the form */
export const NEW_PERSON = {
  ...WHO,
  roleId: optional(id('The role\'s number')),
  participantStatus: optional(said('participantStatus')),
  externalId: optional(said('externalId')),
  notes: optional(said('notes', { max: TEXTS.notes[1] }))
};

/** A row of a file. A role is written by its title or its number */
export const IMPORTED_PERSON = {
  ...WHO,
  middleName: optional(text('The middle name')),
  derpartement: optional(said('derpartement')),
  tag: optional(said('tag')),
  roleId: optional(foundIn(text('The role'), (given) => (typeof given === 'number' ? String(given) : given))),
  participantType: optional(said('participantType')),
  participantStatus: optional(said('participantStatus')),
  externalId: optional(said('externalId')),
  notes: optional(said('notes', { max: LONG })),
  toolAccess: optional(recordOf('The tool login', {
    tool: optional(text('the tool')),
    username: optional(text('the username')),
    accessCode: optional(text('the access code')),
    toolType: optional(text('the type of tool')),
    toolUrl: optional(text('the link of the tool')),
    toolDescription: optional(text('the description of the tool'))
  }))
};

/** What may be changed. The lengths are checked by refuseTooLong, which knows what was saved */
export const CHANGED_PERSON = {
  ...Object.fromEntries(Object.keys(TEXTS).map((field) => [field, optional(WHO[field] ? trimmed(said(field, { max: LONG })) : said(field, { max: LONG }), { empty: WHO[field] ? STAYS : null })])),
  role: optional(idOf('The role\'s number'))
};

/** One of the organization's people, as the window that adds them sends them: with their enrolment, as a record, or the key */
export const CHOSEN_PERSON = foundIn(key('a person'), (sent) => sent?.participant?.id ?? sent?.id ?? sent);

/**
 * Refuses a text that is changed to a longer one than its limit. One that stays as it was is fine at any length: the
 * edit window sends all of them, and a person can have been saved before there were limits.
 *
 * @param {Object} changes
 * @param {Object} saved - The person as they are
 * @throws {ValidationError}
 */
export function refuseTooLong(changes, saved) {
  const fields = Object.fromEntries(Object.entries(TEXTS)
    .filter(([field, [, max]]) => changes[field]?.length > max && changes[field] !== saved[field])
    .map(([field, [what, max]]) => [field, `${what} is longer than ${max} characters`]));
  if (Object.keys(fields).length > 0) throw new ValidationError(Object.values(fields).join('. '), { fields });
}

/** What is there already, when the database refuses somebody for it. Otherwise null */
export function takenText(error) {
  const fields = error?.code === 'P2002' ? [error.meta?.target].flat().join() : '';
  if (fields.includes('externalId')) return 'A participant with this external ID already exists for this client.';
  if (fields.includes('email')) return 'A participant with this email address already exists in this organization.';
  if (fields.includes('projectId')) return 'This person is already enrolled in this project.'; // added twice at once
  return null;
}
