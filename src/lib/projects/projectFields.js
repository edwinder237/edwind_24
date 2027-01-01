/**
 * What is accepted of a project: in the form that makes one, when it is changed, and as its settings. And what a list
 * of projects reads of each.
 */
import { PROJECT_STATUS } from '../../constants/index.js';
import { LONG, STAYS, day, id, key, listOf, number, oneOf, optional, orStays, text, trimmed, yesNo } from '../api/accepts.js';
import { PERSON_SUMMARY_FIELDS } from '../api/responseFields.js';
import { DAY_NAMES } from './importSchedule.js';

const TITLE = trimmed(text('The title', { max: 255 }));
const DESCRIPTION = text('The description', { max: 1000 });
// The screens send both written as JSON
const TOPICS = text('The topics', { max: LONG });
const PLACE = text('The place', { max: LONG });
const RECIPIENT = id('The training recipient\'s number');
const CURRICULUM = id('The curriculum\'s number');
const PERIOD = { startDate: optional(day('The start date')), endDate: optional(day('The end date')) };
export const STATUS = oneOf('The status', Object.values(PROJECT_STATUS));

export const NEW_PROJECT = {
  cuid: key('The project\'s key'),
  title: TITLE,
  summary: optional(DESCRIPTION),
  duration: optional(number('The duration', { min: 0, whole: true })),
  tags: optional(TOPICS, { empty: STAYS }),
  projectType: optional(text('The type')),
  projectCategory: optional(text('The category')),
  backgroundImg: optional(text('The picture')),
  color: optional(text('The colour')),
  language: optional(text('The language'), { empty: STAYS }),
  location: optional(PLACE, { empty: STAYS }),
  published: optional(yesNo('Shared'), { empty: STAYS }),
  ...PERIOD,
  timezone: optional(text('The time zone')),
  sub_organizationId: optional(id('The sub-organization\'s number')),
  trainingRecipientId: optional(RECIPIENT),
  curriculumId: optional(CURRICULUM),
  isDefaultCurriculum: optional(yesNo('A default curriculum')),
  instructorId: optional(id('The instructor\'s number'))
};

/** In the words of the screens: some fields have another name in the database */
export const CHANGED_PROJECT = {
  title: orStays(TITLE),
  description: optional(DESCRIPTION),
  type: optional(text('The type')),
  tags: optional(TOPICS, { empty: '[]' }),
  ...PERIOD,
  language: orStays(text('The language')),
  location: optional(PLACE, { empty: '' }),
  trainingRecipientId: optional(RECIPIENT),
  curriculumId: optional(CURRICULUM),
  replacedCurriculumId: optional(CURRICULUM),
  sharing: orStays(yesNo('Shared')),
  backgroundImg: optional(text('The picture')),
  color: optional(text('The colour')),
  projectStatus: orStays(STATUS)
};

export const PROJECT_SETTINGS = {
  ...PERIOD,
  startOfDayTime: orStays(text('The start of the day')),
  endOfDayTime: orStays(text('The end of the day')),
  lunchTime: optional(text('The lunch break')),
  timezone: orStays(text('The time zone')),
  workingDays: orStays(listOf('The working days', oneOf('a day', DAY_NAMES)))
};

/**
 * What the projects list reads of each project: what its cards, search, filters, sorts and the
 * training recipients page show, and no more (no curriculum, settings or person rows). A linked
 * record keeps its sub_organizationId so that projectAnswer can tell it is the organisation's own;
 * projectAnswer takes it out of the answer.
 */
export const PROJECT_LIST_FIELDS = Object.freeze({
  id: true,
  title: true,
  summary: true,
  projectStatus: true,
  projectType: true,
  tags: true,
  published: true,
  startDate: true,
  endDate: true,
  createdAt: true,
  CreatedBy: true,
  trainingRecipientId: true,
  backgroundImg: true,
  user: { select: PERSON_SUMMARY_FIELDS },
  training_recipient: { select: { name: true, img: true, sub_organizationId: true } },
  sub_organization: { select: { title: true, organization: { select: { title: true } } } },
  project_settings: { select: { startDate: true, endDate: true, timezone: true } },
  project_instructors: { select: { instructorType: true, instructor: { select: { firstName: true, lastName: true, sub_organizationId: true } } } }
});

/** A curriculum as the settings of a project show it: with its courses, which are counted there */
export const CURRICULUM_WITH_ITS_COURSES = Object.freeze({
  select: {
    id: true,
    cuid: true,
    title: true,
    description: true,
    createdAt: true,
    updatedAt: true,
    sub_organizationId: true, // for projectAnswer
    // The course is asked for, so that one of another organization isn't counted
    curriculum_courses: { select: { id: true, course: { select: { id: true } } } }
  }
});

/** That curriculum as the answer has it: only the numbers of the places that its courses have in it */
export const withPlacesOnly = ({ curriculum_courses: places, ...curriculum }) => ({ ...curriculum, curriculum_courses: places.map(({ id }) => ({ id })) });
