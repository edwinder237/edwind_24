/**
 * What is accepted of a person: in the form that adds them, in a row of an import, and when they are changed.
 * profilePrefs and credentials aren't: nothing reads them, and the forms only filled them in.
 */
import { ValidationError } from '../errors/index.js';
import { LONG, foundIn, id, idOf, key, optional, recordOf, text, trimmed } from '../api/accepts.js';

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

/** What may be changed. changesOf compares it with what was saved */
export const CHANGED_PERSON = {
  ...Object.fromEntries(Object.keys(TEXTS).map((field) => [field, optional(said(field, { max: LONG }), { empty: field in WHO ? '' : null })])),
  role: optional(idOf('The role\'s number'))
};

/** One of the organization's people, as the window that adds them sends them: with their enrolment, as a record, or the key */
export const CHOSEN_PERSON = foundIn(key('a person'), (sent) => sent?.participant?.id ?? sent?.id ?? sent);

/**
 * The texts of a person that are different from what was saved. What stays as it was is fine as it is: the windows send
 * all of it, and a person can have been saved before there were rules.
 *
 * @param {Object} sent
 * @param {Object} saved - The person as they are
 * @returns {Object}
 * @throws {ValidationError} For who they are: when it is emptied. For every text: when it is longer than its limit
 */
export function changesOf(sent, saved) {
  const changes = {};
  const fields = {};
  for (const [field, value] of Object.entries(sent).filter(([name, one]) => one !== saved[name])) {
    const [what, max] = TEXTS[field];
    const words = field in WHO ? value.trim() : value;
    if (words === '') fields[field] = `${what} is missing`;
    else if (words?.length > max) fields[field] = `${what} is longer than ${max} characters`;
    // People are looked up by their address in small letters, when they are added again or imported
    else changes[field] = field === 'email' ? words.toLowerCase() : words;
  }
  if (Object.keys(fields).length > 0) throw new ValidationError(Object.values(fields).join('. '), { fields });
  return changes;
}

/** What an import leaves as it is on somebody who is here already. Not their type and status: the window fills those in itself */
const KEPT = { firstName: 'first name', lastName: 'last name', middleName: 'middle name', derpartement: 'department', externalId: 'external ID', notes: 'note' };

/** What a file says otherwise about somebody who is here already, in words */
export const saidOtherwise = (given, saved) => Object.entries(KEPT).filter(([field]) => given[field] && given[field] !== saved[field]).map(([, what]) => what);

/** What is there already, when the database refuses somebody for it. Otherwise null */
export function takenText(error) {
  const fields = error?.code === 'P2002' ? [error.meta?.target].flat().join() : '';
  if (fields.includes('externalId')) return 'A participant with this external ID already exists for this client.';
  if (fields.includes('email')) return 'A participant with this email address already exists in this organization.';
  if (fields.includes('projectId')) return 'This person is already enrolled in this project.'; // added twice at once
  return null;
}
