// Run with: node --test tests/unit/tableFile.test.mjs
// The file that somebody chooses for the participants or the tool logins: every value arrives as it is in the file, a row
// has the number that a spreadsheet shows, and what can't be read for sure is said.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import XLSX from 'xlsx';
import { csvCells, readChosenTable, readTableFile } from '../../src/lib/files/tableFile.js';

const bytes = (text) => new TextEncoder().encode(text).buffer;
const LOGINS = { asWritten: ['accessCode'] };
const HEAD = 'email,toolId,username,accessCode';
const csv = (text, options = LOGINS) => readTableFile('logins.csv', bytes(text), options);
const codes = ({ rows }) => rows.map(({ accessCode }) => accessCode);

const HARD = ['a,b', 'a"b', '"a"', '""', '"', 'a;b', 'a\tb', 'a\nb', ',', '",', '0012', '1e5', '=1+1', 'é€ñ', '\'x', '12345678901234567890', 'TRUE'];

/** As the spreadsheet programs write it */
const written = (table, separator, lineEnd) => {
  const cell = (value) => ([separator, '"', '\r', '\n'].some((sign) => value.includes(sign)) ? `"${value.replaceAll('"', '""')}"` : value);
  return table.map((row) => row.map(cell).join(separator) + lineEnd).join('');
};

test('an access code arrives as it is, whatever is in it', () => {
  const table = [HEAD.split(','), ...HARD.map((code) => ['a@example.test', '5', 'u', code])];
  const sheet = XLSX.utils.aoa_to_sheet(table);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'logins');
  for (const FS of [',', ';', '\t']) {
    for (const RS of ['\n', '\r\n']) {
      for (const start of ['', '\uFEFF']) {
        const read = csv(start + written(table, FS, RS));
        assert.deepEqual([read.headers, codes(read), read.errors], [HEAD.split(','), HARD, []], JSON.stringify([FS, RS, start]));
      }
    }
  }
  const excel = readTableFile('Logins.XLSX', XLSX.write(book, { type: 'array', bookType: 'xlsx' }), LOGINS);
  assert.deepEqual([codes(excel), excel.errors], [HARD, []]);
});

test('a value with a comma in quotes leaves the columns after it where they are', () => {
  const { rows, errors } = csv('firstName,lastName,company,email\r\nAnn,Smith,"Smith, Inc.",ann@example.test\r\n', {});
  assert.deepEqual([rows.map((row) => ({ ...row })), errors], [[{ firstName: 'Ann', lastName: 'Smith', company: 'Smith, Inc.', email: 'ann@example.test', _rowIndex: 2 }], []]);
});

test('what can\'t be read for sure is said with its row', () => {
  assert.deepEqual(csv(`${HEAD}\na,5,u,ok\nb,5,u,x,y\nc,5,u,ok,,\n`).errors, ['Row 3: There are more values than columns. A value with a comma in it must be in quotes']);
  assert.throws(() => csv(`${HEAD}\na,5,u,ok\nb,5,u,"open\nc,5,u,ok`), { message: 'Row 3: a quote is opened and not closed' });
  assert.throws(() => csv(`${HEAD}\na,5,u,"x"y\n`), { message: 'Row 2: there is text right after a closing quote' });
  const spaces = csv(`${HEAD}\n a , 5 , "u" , "x" \nb,5,u," x"\nc,5,u,x \nd,5,u,   \n`);
  assert.deepEqual(codes(spaces), ['x', ' x', 'x ', '']);
  assert.deepEqual(Object.values(spaces.rows[0]), ['a', '5', 'u', 'x', 2]);
  assert.deepEqual(spaces.errors, [3, 4].map((row) => `Row ${row}: The accessCode starts or ends with a space or an empty line`));
  for (const text of ['', '\n\n', HEAD, `${HEAD}\n\n , \n`]) assert.deepEqual(csv(text), { headers: [], rows: [], errors: ['File must contain at least a header row and one data row'] });
  assert.equal(readTableFile('logins.pdf', bytes('x')).errors.length, 1);
});

test('a row has the number that it has in the file, after empty ones and line breaks in a value too', () => {
  const numbers = ({ rows }) => rows.map(({ _rowIndex }) => _rowIndex);
  assert.deepEqual(numbers(csv(`${HEAD}\na,5,u,x\n\n,,,\nb,5,u,"x\ny"\nc,5,u,x`)), [2, 5, 6]);
  assert.deepEqual(numbers(csv(`\n${HEAD}\na,5,u,x\n`)), [3]);
  const sheet = XLSX.utils.aoa_to_sheet([HEAD.split(','), ['a', 5, 'u', 'x'], [], ['b', 5, 'u', 'x']], { origin: 'A3' });
  sheet['!ref'] = 'A3:D6';
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'logins');
  assert.deepEqual(numbers(readTableFile('l.xlsx', XLSX.write(book, { type: 'array', bookType: 'xlsx' }))), [4, 6]);
});

/** An Excel file of these sheets, and with something else in the text of its first one */
const excel = (sheets, change = (xml) => xml, Workbook = undefined) => {
  const book = XLSX.utils.book_new();
  sheets.forEach((table, place) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(table), `s${place}`));
  const file = XLSX.CFB.read(XLSX.write({ ...book, Workbook }, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const sheet = XLSX.CFB.find(file, '/xl/worksheets/sheet1.xml');
  sheet.content = Buffer.from(change(Buffer.from(sheet.content).toString()));
  return XLSX.CFB.write(file, { type: 'buffer', fileType: 'zip' });
};
const TABLE = [HEAD.split(','), ['a', '5', 'u', 'x'], ['b', '5', 'u', 'y']];

test('the size that an Excel file gives itself doesn\'t count, nor how far away a cell is', () => {
  const quick = (file) => {
    const start = performance.now();
    const read = readTableFile('l.xlsx', file, LOGINS);
    assert.ok(performance.now() - start < 2000);
    return read;
  };
  const claimed = excel([TABLE], (xml) => xml.replace(/<dimension ref="[^"]*"/, '<dimension ref="A1:XFD1048576"'));
  assert.deepEqual(codes(quick(claimed)), ['x', 'y']);
  const far = quick(excel([TABLE], (xml) => xml.replace('</sheetData>', '<row r="1048576"><c r="XFD1048576" t="str"><v>z</v></c></row></sheetData>')));
  assert.deepEqual(far.rows.map(({ _rowIndex }) => _rowIndex), [2, 3, 1048576]);
  const wide = Array.from({ length: 15000 }, (_, place) => `<row r="${place + 4}"><c r="XFD${place + 4}" t="str"><v>z</v></c></row>`).join('');
  assert.equal(quick(excel([TABLE], (xml) => xml.replace('</sheetData>', `${wide}</sheetData>`))).rows.length, 15002);
});

test('more rows or columns than a table of people has: refused, with the limit', () => {
  const rows = (count) => csv(`${HEAD}\n${'a,5,u,x\n'.repeat(count)}`);
  assert.equal(rows(20000).rows.length, 20000);
  assert.deepEqual(rows(20001), { headers: [], rows: [], errors: ['The file has more than 20,000 rows. Split it into smaller ones'] });
  const columns = (count) => [Array.from({ length: count }, (_, place) => `c${place}`), ['x']];
  const errors = ['The file has more than 200 columns. Take out what is to the right of the table'];
  for (const read of [(table) => csv(table.map((row) => row.join()).join('\n')), (table) => readTableFile('l.xlsx', excel([table]))]) {
    assert.deepEqual([read(columns(200)).headers.length, read(columns(200)).errors], [200, []]);
    assert.deepEqual([201, 5000].map((count) => read(columns(count)).errors), [errors, errors]);
  }
  const blank = csv(`${HEAD}${','.repeat(5000)}\na,5,u,x\n`);
  assert.deepEqual([blank.headers.length, blank.errors], [200, []]);
  assert.deepEqual(csv(`${HEAD}${','.repeat(300)}more\na,5,u,x\n`).errors, errors);
});

test('the first sheet that a person sees is the one that is read', () => {
  const other = [HEAD.split(','), ['h', '5', 'u', 'hidden']];
  const sheets = [other, other, TABLE, other];
  assert.deepEqual(codes(readTableFile('l.xlsx', excel(sheets, undefined, { Sheets: [{ Hidden: 1 }, { Hidden: 2 }, { Hidden: 0 }, { Hidden: 0 }] }))), ['x', 'y']);
  assert.deepEqual(codes(readTableFile('l.xlsx', excel([TABLE, other]))), ['x', 'y']);
});

test('a cell that Excel could not work out is empty', () => {
  const file = excel([TABLE], (xml) => xml.replace(/<c r="D2"[^>]*>.*?<\/c>/, '<c r="D2" t="e"><v>#DIV/0!</v></c>'));
  assert.deepEqual(codes(readTableFile('l.xlsx', file)), ['', 'y']);
});

test('the same column twice is refused by its name, and a column can have any name', () => {
  assert.deepEqual(csv('email,accessCode,notes, accessCode \na,x,,y\n'), { headers: [], rows: [], errors: ['The column accessCode is in the file twice. Take one out'] });
  assert.deepEqual(csv(',,email,email\n,,a,b\n').errors, ['The column email is in the file twice. Take one out'], 'beside ones without a name');
  const { rows, errors } = csv('__proto__,constructor,,,email\np,c,,,a\n');
  assert.deepEqual([rows[0].__proto__, rows[0].constructor, rows[0].email, errors], ['p', 'c', 'a', []]);
});

test('numbers in Excel: in full, and with the zeros that are shown', () => {
  const sheet = XLSX.utils.aoa_to_sheet([HEAD.split(','), ['a', 5, 'u', 12], ['b', 5, 'u', 123456789012345], ['c', 5, 'u', 1234.5]]);
  sheet.D2.z = '0000';
  sheet.D4.z = '#,##0';
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'logins');
  const { rows } = readTableFile('l.xlsx', XLSX.write(book, { type: 'array', bookType: 'xlsx' }), LOGINS);
  assert.deepEqual(rows.map(({ toolId, accessCode }) => [toolId, accessCode]), [['5', '0012'], ['5', '123456789012345'], ['5', '1234.5']]);
});

test('accents in the older encoding of Windows', () => {
  const old = Uint8Array.from(Buffer.from('firstName;email\r\nZoé;zoe@example.test\r\n', 'latin1'));
  assert.equal(readTableFile('p.csv', old.buffer).rows[0].firstName, 'Zoé');
});

test('an empty last value, and a long file', () => {
  assert.deepEqual(csvCells('a,b,\n,,\n"",x\n'), [['a', 'b', ''], ['', '', ''], ['', 'x']]);
  const long = csv(`${HEAD}\n${'a@example.test,5,u,"x,""y"\n'.repeat(20000)}`);
  assert.deepEqual([long.rows.length, long.rows[19999].accessCode, long.errors.length], [20000, 'x,"y', 0]);
});

test('the same file can be chosen again, and one that can\'t be read leaves nothing of the one before', async () => {
  const choose = async (text) => {
    const input = { value: 'C:\\fakepath\\l.csv', files: [new File([text], 'l.csv')] };
    const chosen = await readChosenTable(input, LOGINS);
    assert.equal(input.value, '', 'the browser only tells of a choice that differs from the last one');
    return chosen;
  };
  const good = await choose(`${HEAD}\na,5,u, x\n`);
  assert.deepEqual([good.name, good.headers, codes(good), good.errors.length], ['l.csv', HEAD.split(','), [' x'], 1]);
  assert.deepEqual(await choose(`${HEAD}\na,5,u,"x\n`), { name: 'l.csv', headers: [], rows: [], errors: ['Error parsing file: Row 2: a quote is opened and not closed'] });
  assert.equal(await readChosenTable({ value: '', files: [] }), null);
});

test('both windows use this reader, and none of their own', () => {
  const folder = '../../src/sections/apps/project-manager/Poject-page/Participants/components/ParticipantsTable/';
  for (const [file, column] of [['AddParticipantOptionsDialog', 'toolAccess_accessCode'], ['BulkCredentialUploadDialog', 'accessCode']]) {
    const code = readFileSync(new URL(`${folder}${file}.js`, import.meta.url), 'utf8');
    assert.match(code, new RegExp(`readChosenTable\\([^;]*asWritten: \\['${column}'\\]`), file);
    assert.doesNotMatch(code, /split\('(,|\\n)'\)|XLSX\.read\b|accessCode\?*\.trim/, file);
  }
});
