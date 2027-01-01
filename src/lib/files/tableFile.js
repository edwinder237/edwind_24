import * as XLSX from 'xlsx';

/**
 * The reader of a table that somebody chooses in a window: a CSV or an Excel file with the names of the columns in its
 * first row. A value arrives as it is in the file. What can't be read for sure is said, never guessed.
 */

/** Excel writes a CSV in UTF-8 with a mark at the start, which isn't in the text then, or in the older encoding of Windows */
function textOf(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Excel separates with the sign of the computer's region: the one that the names of the columns are separated with */
function separatorOf(text) {
  const names = text.trimStart().split(/[\r\n]/, 1)[0].replace(/"[^"]*"/g, '');
  const times = (sign) => names.split(sign).length;
  return [',', ';', '\t'].reduce((most, sign) => (times(sign) > times(most) ? sign : most));
}

/**
 * The cells of a CSV, row by row, as the spreadsheet programs write it: a cell with a separator, a quote or a line break
 * in it stands in quotes, and a quote in it is doubled. Empty rows are in the list, so that its places are the rows of
 * the file as a spreadsheet counts them.
 * @param {string} text
 * @returns {string[][]}
 */
export function csvCells(text) {
  const separator = separatorOf(text);
  const quoted = /[ ]*"([^"]*(?:""[^"]*)*)"[ ]*/y;
  const opened = /[ ]*"/y;
  const plain = new RegExp(`[^${separator}\r\n]*`, 'y');
  const lineEnd = /\r\n|\r|\n/y;
  let at = 0;
  const take = (pattern) => {
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (found) at = pattern.lastIndex;
    return found;
  };

  const rows = [];
  let row = [];
  while (at < text.length || row.length > 0) {
    const inQuotes = take(quoted);
    if (!inQuotes && take(opened)) throw new Error(`Row ${rows.length + 1}: a quote is opened and not closed`);
    row.push(inQuotes ? inQuotes[1].replaceAll('""', '"') : take(plain)[0]);

    if (text[at] === separator) {
      at += 1;
      continue;
    }
    if (!take(lineEnd) && at < text.length) throw new Error(`Row ${rows.length + 1}: there is text right after a closing quote`);
    rows.push(row);
    row = [];
  }
  return rows;
}

const MOST_ROWS = 20000;
const MOST_COLUMNS = 200;

/** A number is given in full, or as it is shown when that starts with a zero */
function valueOf({ t: type, v: value, w: shown }) {
  if (type === 'e' || value === undefined || value === null) return '';
  return type === 's' || (type === 'n' && !/^0\d+$/.test(shown)) ? String(value) : String(shown ?? value);
}

/**
 * The rows of the first sheet that a person sees, by the cells that are in the file. What the file says about its own
 * size isn't used: it can name the whole sheet, a million rows.
 */
function sheetRows(bytes) {
  const workbook = XLSX.read(bytes, { type: 'array' });
  const seen = workbook.SheetNames.find((_, place) => !workbook.Workbook?.Sheets?.[place]?.Hidden);
  const rows = new Map();
  for (const [address, cell] of Object.entries(workbook.Sheets[seen ?? workbook.SheetNames[0]])) {
    if (address.startsWith('!')) continue;
    const { r, c } = XLSX.utils.decode_cell(address);
    if (!rows.has(r)) rows.set(r, []);
    rows.get(r)[Math.min(c, MOST_COLUMNS)] = valueOf(cell); // one further out is one too many, however far
  }
  return [...rows].sort(([one], [other]) => one - other).map(([r, cells]) => ({ cells: Array.from(cells, (cell) => cell ?? ''), number: r + 1 }));
}

const isFilled = (row) => row.some((cell) => cell.trim() !== '');

/**
 * @param {string} name - Of the file: its ending says what it is
 * @param {ArrayBuffer} content
 * @param {{ asWritten?: string[] }} [options] - Columns where a blank at the start or the end is said, and not taken away
 * @returns {{ headers: string[], rows: Object[], errors: string[] }} Each row by the names of the columns, and its
 *   number in the file in `_rowIndex`
 */
export function readTableFile(name, content, { asWritten = [] } = {}) {
  const refused = (reason) => ({ headers: [], rows: [], errors: [reason] });
  const isCsv = /\.csv$/i.test(name);
  if (!isCsv && !/\.(xlsx|xls|numbers)$/i.test(name)) return refused('Please select a CSV or Excel file (.csv, .xlsx, .xls, .numbers)');

  const bytes = new Uint8Array(content);
  const all = isCsv ? csvCells(textOf(bytes)).map((cells, index) => ({ cells, number: index + 1 })) : sheetRows(bytes);
  const [first, ...others] = all.filter(({ cells }) => isFilled(cells));
  if (others.length === 0) return refused('File must contain at least a header row and one data row');
  if (others.length > MOST_ROWS) return refused(`The file has more than ${MOST_ROWS.toLocaleString('en')} rows. Split it into smaller ones`);

  if (isFilled(first.cells.slice(MOST_COLUMNS))) return refused(`The file has more than ${MOST_COLUMNS} columns. Take out what is to the right of the table`);
  const headers = first.cells.slice(0, MOST_COLUMNS).map((cell) => cell.trim());
  const twice = headers.find((header, place) => header !== '' && headers.indexOf(header) !== place);
  if (twice) return refused(`The column ${twice} is in the file twice. Take one out`);

  const errors = [];
  const rows = others.map(({ cells, number }) => {
    // A value with a comma that isn't in quotes: the columns after it would be one too far
    if (isCsv && isFilled(cells.slice(headers.length))) errors.push(`Row ${number}: There are more values than columns. A value with a comma in it must be in quotes`);
    const row = Object.create(null); // a column can have any name
    headers.forEach((header, place) => {
      const value = cells[place] ?? '';
      row[header] = asWritten.includes(header) && value.trim() !== '' ? value : value.trim();
      if (row[header] !== value.trim()) errors.push(`Row ${number}: The ${header} starts or ends with a space or an empty line`);
    });
    row._rowIndex = number;
    return row;
  });
  return { headers, rows, errors };
}

/**
 * The table of the file that was just chosen, or null without one. What it gives takes the place of the file before it,
 * also when this one can't be read.
 * @param {HTMLInputElement} input - Emptied, so that the same file can be chosen again once it is corrected
 * @param {{ asWritten?: string[] }} [options]
 * @returns {Promise<{ name: string, headers: string[], rows: Object[], errors: string[] }|null>}
 */
export async function readChosenTable(input, options) {
  const file = input.files[0];
  if (!file) return null;
  input.value = '';
  try {
    return { name: file.name, ...readTableFile(file.name, await file.arrayBuffer(), options) };
  } catch (error) {
    return { name: file.name, headers: [], rows: [], errors: [`Error parsing file: ${error.message}`] };
  }
}
