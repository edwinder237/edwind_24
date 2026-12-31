// Run with: node --test tests/unit/scheduleSendResult.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { invitesSentNotice, scheduleSentNotice } from '../../src/utils/scheduleSendResult.js';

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
  assert.ok(route.indexOf('const pdfBuffer = await withinTime(renderTrainerSchedulePdf(') < route.indexOf('pdfAttachment = {'));
  assert.match(route, /\} catch \(pdfError\) \{[^}]*\/\/ The email goes out without the PDF, and the answer says so \(pdfAttached: false\)\s*\}/);
});

test('the screen builds its message from the answer', () => {
  const screen = readFileSync(`${root}src/sections/apps/project-manager/Poject-page/Agenda-tab/features/scheduling/components/ScheduleExport.js`, 'utf8');
  assert.match(screen, /const notice = scheduleSentNotice\(\{ recipients: toEmails, result \}\);/);
  assert.match(screen, /setTrainerEmailResult\(\{ type: notice\.type, message: notice\.message \}\);/);
  assert.ok(!/message: `Schedule sent to \$\{recipientSummary\}`/.test(screen), 'the old message that could not mention the PDF is gone');
});

test('events that were left out are named by number, with or without a missing PDF', () => {
  assert.deepEqual(scheduleSentNotice({ recipients: ONE, result: { eventsLeftOut: 1 } }), {
    type: 'warning', message: 'Schedule sent to lee@example.test. 1 event was left out: it was not found in this project.', showForMs: 10000
  });
  assert.equal(
    scheduleSentNotice({ recipients: THREE, result: { eventsLeftOut: 2, pdfRequested: true, pdfAttached: false } }).message,
    'Schedule sent to 3 recipients, but the PDF could not be attached. 2 events were left out: they were not found in this project.'
  );
  for (const eventsLeftOut of [0, undefined, null, -1, 'two']) assert.equal(scheduleSentNotice({ recipients: ONE, result: { eventsLeftOut } }).type, 'success');
});

test('calendar invites say it too', () => {
  assert.deepEqual(invitesSentNotice({ message: 'Sent!', result: { eventsLeftOut: 0 } }), { type: 'success', message: 'Sent!', showForMs: 3000 });
  assert.deepEqual(invitesSentNotice({ message: 'Sent!', result: { eventsLeftOut: 3 } }), {
    type: 'warning', message: 'Sent! 3 events were left out: they were not found in this project.', showForMs: 10000
  });
});

test('both routes answer with the number, and the screen uses it', () => {
  const schedule = readFileSync(`${root}src/pages/api/projects/trainer-schedule.js`, 'utf8');
  assert.match(schedule, /eventsLeftOut: countEventsLeftOut\(req\.body\.events, events\)/);
  assert.equal(schedule.split('eventsLeftOut: schedule.eventsLeftOut').length - 1, 2, 'in the preview and in the send');
  assert.match(readFileSync(`${root}src/pages/api/projects/send-calendar-invites.js`, 'utf8'), /eventsLeftOut: countEventsLeftOut\(req\.body\.events, events\)/);
  const screen = readFileSync(`${root}src/sections/apps/project-manager/Poject-page/Agenda-tab/features/scheduling/components/ScheduleExport.js`, 'utf8');
  assert.match(screen, /const notice = invitesSentNotice\(\{/);
});
