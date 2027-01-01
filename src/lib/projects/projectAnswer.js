import { projectStatusOf } from '../../constants/index.js';
import { OMITTED_FIELDS } from '../prisma/omittedFields.js';
import { idFieldOf, ownsRecord } from '../prisma/tenancy.js';

/**
 * Prepares an answer about an organization's own projects.
 *
 * Older links can lead from a project to records of another organization. The rule:
 * - a visiting participant or instructor is listed, by name and email only;
 * - a course, curriculum, topic, role, support activity, room or training recipient of
 *   another organization is not shown (null), nor is its id. Lists of links leave such links out in the
 *   query already, with a filter on the owner;
 * - fields of a participant that no screen reads are left out, whoever the person belongs to;
 * - a status is one of the app's own, also where an older one was saved.
 *
 * It works at any depth, because the same person appears in a project's participants, groups
 * and events. A record is shown only when its owner is known: a query that forgets to select
 * the owner shows nothing, instead of too much.
 */

const PEOPLE = Object.freeze({
  participant: (person) => person.sub_organization,
  instructor: (person) => person.sub_organizationId
});

const CONTENT = Object.freeze({
  course: (record) => record.sub_organizationId,
  curriculum: (record) => record.sub_organizationId,
  topic: (record) => record.sub_organizationId,
  role: (record) => record.sub_organizationId,
  training_recipient: (record) => record.sub_organizationId,
  supportActivity: (record) => record.curriculum?.sub_organizationId,
  room: (record) => record.training_recipient?.sub_organizationId
});

/** Fields of a participant that no screen reads. */
export const PERSON_FIELDS_NEVER_SENT = Object.freeze(Object.keys(OMITTED_FIELDS.participants));

/**
 * The free-form (Json) fields of the database: what is inside is not a record, and is passed on
 * as it is. A name that is also a relation somewhere ("activities") is not on the list, so its
 * records are looked at. A unit test holds this list to the schema.
 */
export const FREE_FORM_FIELDS = Object.freeze([
  'JSONContent', 'JSONSyllabus', 'availability', 'credentials', 'customFeatures', 'customLimits', 'extendedProps',
  'features', 'fieldChanges', 'info', 'learningObjectives', 'location', 'metadata', 'newValue', 'previousValue', 'profilePrefs',
  'providerConfig', 'qualifications', 'resourceLimits', 'rootCauses', 'snapshotData', 'successMetrics', 'tags'
]);
const FREE_FORM = new Set(FREE_FORM_FIELDS);

const isRecord = (value) => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));

/**
 * A relation called "participant" leads to an enrolment or to a person. An enrolment is known by
 * its link to a person. Everything else is taken for a person, so the owner is always checked.
 */
const isEnrolment = (value) => 'participantId' in value || 'participant' in value;
const SHOWN_OF_A_VISITOR = ['id', 'firstName', 'lastName', 'email'];

function without(record, fields) {
  return Object.fromEntries(Object.entries(record).filter(([field]) => !fields.includes(field)));
}

function person(record, owner, subOrganizationIds) {
  const known = without(record, [...PERSON_FIELDS_NEVER_SENT, 'sub_organization', 'sub_organizationId']);
  if (ownsRecord(owner, subOrganizationIds)) return projectAnswer(known, subOrganizationIds);
  return Object.fromEntries(Object.entries(known).map(([field, value]) => {
    if (SHOWN_OF_A_VISITOR.includes(field)) return [field, value];
    return [field, Array.isArray(value) ? [] : null];
  }));
}

/**
 * @param {unknown} value - An answer, or a part of one, as the query returned it
 * @param {number[]} subOrganizationIds - The caller's sub-organizations
 */
export function projectAnswer(value, subOrganizationIds) {
  if (Array.isArray(value)) return value.map((item) => projectAnswer(item, subOrganizationIds));
  if (!isRecord(value)) return value;
  // An empty link with an id is one that req.db left out: another organization's
  const isOwn = (link) => isRecord(value[link]) && ownsRecord(CONTENT[link](value[link]), subOrganizationIds);
  const hiddenIds = Object.keys(CONTENT).filter((link) => value[link] !== undefined && !isOwn(link)).map(idFieldOf);
  return Object.fromEntries(Object.entries(value).map(([field, inner]) => {
    if (FREE_FORM.has(field)) return [field, inner];
    if (field === 'projectStatus') return [field, projectStatusOf(inner)];
    if (hiddenIds.includes(field)) return [field, null];
    if (!isRecord(inner)) return [field, projectAnswer(inner, subOrganizationIds)];
    if (Object.hasOwn(PEOPLE, field) && !isEnrolment(inner)) return [field, person(inner, PEOPLE[field](inner), subOrganizationIds)];
    if (Object.hasOwn(CONTENT, field)) {
      if (!ownsRecord(CONTENT[field](inner), subOrganizationIds)) return [field, null];
      return [field, projectAnswer(without(inner, ['sub_organizationId']), subOrganizationIds)];
    }
    return [field, projectAnswer(inner, subOrganizationIds)];
  }));
}

/** What a query selects of an event's course and room, so that their owner is known. Spread it into its include. */
export const EVENT_NAMES = Object.freeze({
  course: { select: { id: true, title: true, sub_organizationId: true } },
  room: { select: { name: true, location: true, capacity: true, training_recipient: { select: { sub_organizationId: true } } } }
});

/**
 * An event as it may be shown, sent by email or written to a calendar: with the course and the
 * room of its own organization only. An older event can name another organization's.
 *
 * @param {Object|null} event - As the query returned it, with EVENT_NAMES
 * @param {number[]} subOrganizationIds - The caller's sub-organizations
 */
export function withOwnNames(event, subOrganizationIds) {
  if (!event) return event;
  return { ...event, ...projectAnswer({ course: event.course ?? null, room: event.room ?? null }, subOrganizationIds) };
}
