// Run with: node --test tests/unit/csvExport.test.mjs
// A table's CSV export (utils/csvExport.js, used by components/DataTable.js). react-csv reads each header's key as a
// path in the row; a column read by a function gave it a function, and the Rooms tab stopped as soon as it had a
// room. Now such a column is exported under its id, with the value the table shows. The real react-csv builds
// the file here, as the export link does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');
const { toCSV } = require('react-csv/lib/core');

// The Rooms tab's columns, as they are
const columns = [
  { Header: 'Room', accessor: 'name' },
  { Header: 'Training Recipient', id: 'training_recipient_name', accessor: (row) => row.training_recipient?.name ?? '' },
  { Header: 'Location', accessor: 'location' },
  { Header: 'Actions', id: 'actions', accessor: (row) => row, disableSortBy: true },
  { Header: 'Notes', accessor: 'notes' }
];
const rooms = [
  { id: 1, name: 'Made-up room A', location: 'Floor 1', notes: 'Made-up', training_recipient: { name: 'Made-up recipient' } },
  { id: 2, name: 'Made-up room B', location: 'Floor 2', notes: '', training_recipient: null }
];

test('a column read by a function is exported under its id, with the value the table shows', async () => {
  const { csvHeadersOf, csvRowsOf } = await load('utils/csvExport.js');
  const headers = csvHeadersOf(columns, ['actions']);
  assert.deepEqual(headers, [
    { label: 'Room', key: 'name' },
    { label: 'Training Recipient', key: 'training_recipient_name' },
    { label: 'Location', key: 'location' },
    { label: 'Notes', key: 'notes' }
  ], 'no header key is a function; a hidden column is left out by its id');
  const csv = toCSV(csvRowsOf(columns, rooms), headers, ',', '"');
  assert.equal(csv.split('\n')[0], '"Room","Training Recipient","Location","Notes"');
  assert.match(csv, /"Made-up room A","Made-up recipient","Floor 1","Made-up"/);
  assert.match(csv, /"Made-up room B","","Floor 2",""/);
  assert.throws(() => toCSV(rooms, columns.map((col) => ({ label: col.Header, key: col.accessor })), ',', '"'), /replace is not a function/, 'as it was: react-csv stops on a function');
});

test('columns read by a name are exported as before, and rows without a function column are passed as they are', async () => {
  const { csvHeadersOf, csvRowsOf } = await load('utils/csvExport.js');
  const plain = [{ Header: 'Name', accessor: 'name' }, { Header: () => 'Made-up', accessor: 'title' }];
  assert.deepEqual(csvHeadersOf(plain, ['title']), [{ label: 'Name', key: 'name' }]);
  assert.deepEqual(csvHeadersOf(plain), [{ label: 'Name', key: 'name' }, { label: 'title', key: 'title' }]);
  assert.equal(csvRowsOf(plain, rooms), rooms);
  assert.deepEqual(csvHeadersOf([{ Header: 'No id', accessor: (row) => row.name }]), [], 'a function column without an id is left out');
});

test('DataTable builds its export with these', () => {
  const table = readFileSync(new URL('../../src/components/DataTable.js', import.meta.url), 'utf8');
  assert.match(table, /csvHeadersOf\(columns, hiddenColumns\)/);
  assert.match(table, /data=\{csvRowsOf\(\s+columns,/);
});
