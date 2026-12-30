// Run with: node --test tests/unit/scheduleSendResult.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { scheduleSentNotice } from '../../src/utils/scheduleSendResult.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const ONE = ['lee@example.test'];
const THREE = ['a@example.test', 'b@example.test', 'c@example.test'];

test('a schedule sent with its PDF, or without one being asked for, is a plain success', () => {
  for (const result of [{ pdfRequested: true, pdfAttached: true }, { pdfRequested: false, pdfAttached: false }, {}, undefined]) {
    assert.deepEqual(scheduleSentNotice({ recipients: ONE, result }), { type: 'success', message: 'Schedule sent to lee@example.test', showForMs: 3000 });
  }
  assert.equal(scheduleSentNotice({ recipients: THREE, result: {} }).message, 'Schedule sent to 3 recipients');
});

test('when the PDF was asked for and could not be attached, the message says so and stays longer', () => {
  for (const result of [{ pdfRequested: true, pdfAttached: false }, { pdfRequested: true }, { pdfRequested: true, pdfAttached: 'yes' }]) {
    const notice = scheduleSentNotice({ recipients: ONE, result });
    assert.deepEqual(notice, { type: 'warning', message: 'Schedule sent to lee@example.test, but the PDF could not be attached.', showForMs: 10000 });
  }
  assert.equal(scheduleSentNotice({ recipients: THREE, result: { pdfRequested: true, pdfAttached: false } }).message, 'Schedule sent to 3 recipients, but the PDF could not be attached.');
});

test('the route tells the screen whether the PDF was asked for and whether it was attached', () => {
  const route = readFileSync(`${root}src/pages/api/projects/trainer-schedule.js`, 'utf8');
  assert.match(route, /pdfRequested: Boolean\(includePdf\),\s*pdfAttached: Boolean\(pdfAttachment\)/);
  // the attachment is only set after the PDF was really made
  assert.ok(route.indexOf('const pdfBuffer = await renderPdf(pdfHtml);') < route.indexOf('pdfAttachment = {'));
  assert.match(route, /\} catch \(pdfError\) \{[^}]*\/\/ Continue without attachment if PDF generation fails\s*\}/);
});

test('the screen builds its message from the answer', () => {
  const screen = readFileSync(`${root}src/sections/apps/project-manager/Poject-page/Agenda-tab/features/scheduling/components/ScheduleExport.js`, 'utf8');
  assert.match(screen, /const notice = scheduleSentNotice\(\{ recipients: toEmails, result \}\);/);
  assert.match(screen, /setTrainerEmailResult\(\{ type: notice\.type, message: notice\.message \}\);/);
  assert.ok(!/message: `Schedule sent to \$\{recipientSummary\}`/.test(screen), 'the old message that could not mention the PDF is gone');
});
