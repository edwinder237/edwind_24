import { COLUMNS, COLUMN_OF_GROUP, compareValues } from '../../../../../lib/training/reportRules.js';
import { dayKeyOf } from '../../../../../utils/days.js';

/** True when an export or a sign-off sheet holds only the newest of the records */
export const isPartOf = (shown, total) => shown < total;

/** How many records there are, in words. The screen, the export and the sign-off sheet say the same. */
export const describeRecords = (shown, total) =>
  (isPartOf(shown, total) ? `Newest ${shown} of ${total} records` : `${shown} ${shown === 1 ? 'record' : 'records'}`);

/** A line for what leaves the app, only when records are missing there */
const missingNote = (shown, total) => (isPartOf(shown, total) ? describeRecords(shown, total) : null);

/** Records in the order of the screen. Those with the same value keep the order they came in */
export const sortRecords = (records, sortBy, sortOrder) => [...records].sort((a, b) => compareValues(a[sortBy], b[sortBy], sortOrder));

/** The columns; the one that a report is grouped by comes first */
export const getColumnOrder = (groupBy) => {
  const grouped = COLUMN_OF_GROUP[groupBy];
  return grouped ? [...COLUMNS].sort((a, b) => Number(b.key === grouped) - Number(a.key === grouped)) : [...COLUMNS];
};

/** A sign-off sheet for these records of one course; the first says what course it was. The note says when they are not all */
export const generateSignOffSheetData = (records, total = records.length) => {
  const [firstRecord] = records;
  if (!firstRecord) return null;
  return {
    note: missingNote(records.length, total),
    courseName: firstRecord.courseName,
    duration: firstRecord.duration,
    instructor: firstRecord.instructorName,
    completionDate: firstRecord.completionDate,
    participants: records.map((record) => ({
      id: record.id,
      name: record.participantName,
      department: record.participantDepartment,
      company: record.participantCompany,
      role: record.participantRole,
      trainingRecipient: record.participantTrainingRecipient,
      score: record.score,
      status: record.status
    }))
  };
};

/**
 * One value of a CSV file. A text that a spreadsheet would run as a formula gets a ' in front; a number stays a number.
 * Excel in French starts a new cell at a ";", others at a tab, also inside our quotes: what comes after those is
 * looked at in the same way. The pattern takes a whole run of them at once and then can't fail: a long one stays fast.
 */
const toCell = (value) => {
  const text = String(value ?? '');
  const first = /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  const safe = first.replace(/([;\t\r\n][;\s"]*)([=+\-@])?/g, (all, run, sign) => (sign ? `${run}'${sign}` : all));
  return /[",;\t\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The text of a CSV file. A note about the file as a whole is its first line */
export const toCSV = (records, total = records.length) => {
  const note = missingNote(records.length, total);
  const rows = records.map((record) => COLUMNS.map(({ key }) => (key === 'duration' ? record.duration ?? 0 : record[key])));
  return [...(note ? [[note]] : []), COLUMNS.map(({ label }) => label.toUpperCase()), ...rows]
    .map((row) => row.map(toCell).join(','))
    .join('\n');
};

/** Saves the records as a CSV file */
export const exportToCSV = (records, total, filename = 'training-report') => {
  if (records.length === 0) return;
  const url = URL.createObjectURL(new Blob([toCSV(records, total)], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${filename}-${dayKeyOf(new Date())}.csv`);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
