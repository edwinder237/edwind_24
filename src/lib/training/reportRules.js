/**
 * What the training report's server and screen share: its limits, its groupings and its order.
 */

/** Most records one request answers with */
export const MAX_RECORDS = 500;
/** Records on one page of the screen */
export const RECORDS_ON_SCREEN = 100;
/** Most records in one export, and in one sign-off sheet. Beyond it the newest are taken, and it says so */
export const MAX_EXPORTED = 10000;
export const MAX_ON_SHEET = 1000;

/** Most records whose totals, groups and order by another column than the date are made in one request: about 3 seconds.
 * Two thirds of that is the client making objects of the rows, not the database. When it is too slow: read the roles, clients,
 * projects and courses once each, in place of with every person and event. A draft of it saved about 40 %. */
export const MAX_COUNTED = 100000;
export const TOO_MANY = `Totals, groups and sorting by other columns than the date work for up to ${MAX_COUNTED.toLocaleString('en')} records. Choose a shorter period between the start and end date.`;

/** What a report can be grouped by, and the column that shows it */
export const COLUMN_OF_GROUP = Object.freeze({
  instructors: 'instructorName',
  companies: 'participantCompany',
  trainingRecipients: 'participantTrainingRecipient',
  projects: 'projectName',
  courses: 'courseName',
  roles: 'participantRole',
  status: 'status'
});

/** The columns, in their order. A report can be sorted by each */
export const COLUMNS = Object.freeze([
  ['participantName', 'Participant'],
  ['participantCompany', 'Company'],
  ['participantRole', 'Role'],
  ['participantTrainingRecipient', 'Training Recipient'],
  ['projectName', 'Project'],
  ['courseName', 'Course'],
  ['courseVersion', 'Version'],
  ['participantTag', 'Tag'],
  ['participantExternalId', 'External ID'],
  ['duration', 'Duration (min)'],
  ['instructorName', 'Instructor'],
  ['completionDate', 'Completion Date'],
  ['status', 'Status'],
  ['score', 'Score'],
  ['assessmentAttempts', 'Attempts'],
  ['assessmentDate', 'Assessment Date']
].map(([key, label]) => Object.freeze({ key, label, sortKey: key })));

const words = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const isBlank = (value) => value === null || value === undefined || value === '';

/** The order of two values of one column. What is blank comes last, in either direction */
export function compareValues(one, other, order) {
  if (isBlank(one) || isBlank(other)) return Number(isBlank(one)) - Number(isBlank(other));
  const difference = typeof one === 'number' ? one - other : words.compare(one, other);
  return order === 'asc' ? difference : -difference;
}
