// Run with: node --test tests/unit/emailSendOutcome.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { emailSendOutcome } from '../../src/utils/emailSendOutcome.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = path => readFileSync(`${root}${path}`, 'utf8');
const CARD = 'src/sections/apps/project-manager/Poject-page/Agenda-tab/features/events/components/DraggableEventCard.js';
const TABLE = 'src/sections/apps/project-manager/Poject-page/Participants/components/ParticipantsTable/hooks/useSendParticipantCredentials.js';

test('emails went out and nothing failed: a plain success', () => {
  assert.deepEqual(emailSendOutcome({ emailsSent: 5, emailsFailed: 0, emailsSkipped: 0 }), { sent: 5, failed: 0, skipped: 0, nobodySent: false, color: 'success', headline: 'Email sending completed!' });
  // some skipped, some sent: still a success, the count is shown by the screen
  assert.equal(emailSendOutcome({ emailsSent: 3, emailsSkipped: 2 }).color, 'success');
});

test('nobody was sent anything: a warning that says how many were skipped', () => {
  assert.deepEqual(emailSendOutcome({ emailsSent: 0, emailsFailed: 0, emailsSkipped: 4 }), { sent: 0, failed: 0, skipped: 4, nobodySent: true, color: 'warning', headline: 'No emails were sent: 4 skipped.' });
  assert.deepEqual(emailSendOutcome({ emailsSent: 0 }), { sent: 0, failed: 0, skipped: 0, nobodySent: true, color: 'warning', headline: 'No emails were sent.' });
});

test('a failure is a warning, as before', () => {
  assert.equal(emailSendOutcome({ emailsSent: 4, emailsFailed: 1 }).color, 'warning');
  assert.equal(emailSendOutcome({ emailsSent: 4, emailsFailed: 1 }).headline, 'Email sending completed!');
});

test('a summary that is missing or odd counts as nothing sent', () => {
  for (const summary of [undefined, null, {}, { emailsSent: 'x' }, { emailsSent: -2 }, { emailsSent: null, emailsSkipped: '3' }]) {
    const outcome = emailSendOutcome(summary);
    assert.equal(outcome.nobodySent, true);
    assert.equal(outcome.color, 'warning');
  }
  assert.equal(emailSendOutcome({ emailsSent: null, emailsSkipped: '3' }).headline, 'No emails were sent: 3 skipped.');
});

test('the event card and the participants table take their colour and first line from it', () => {
  for (const path of [CARD, TABLE]) {
    const source = read(path);
    assert.match(source, /import \{ emailSendOutcome \} from 'utils\/emailSendOutcome';/, path);
    assert.match(source, /const outcome = emailSendOutcome\(summary\);/, path);
    assert.match(source, /alert: \{ color: outcome\.color \},/, path);
    assert.match(source, /\$\{outcome\.headline\}/, path);
  }
  assert.match(read(CARD), /if \(outcome\.skipped > 0\) \{\s*message \+= `Skipped: \$\{outcome\.skipped\}\\n`;/);
});

test('the event card names its project when it sends credentials', () => {
  const source = read(CARD);
  const start = source.indexOf("fetch('/api/email/send-credentials-batch'");
  assert.ok(start > 0);
  const call = source.slice(start, source.indexOf('});', start));
  assert.match(call, /projectId: project\?\.id\b/, 'the request carries the project id');
  assert.match(call, /participants: emailParticipants,/);
});

test('the survey screen warns too when nobody was sent anything', () => {
  const source = read('src/sections/apps/project-manager/Poject-page/Participants/components/ParticipantsTable/hooks/useSendSatisfactionSurvey.js');
  assert.match(source, /import \{ emailSendOutcome \} from 'utils\/emailSendOutcome';/);
  assert.match(source, /const outcome = emailSendOutcome\(summary\);/);
  assert.match(source, /outcome\.nobodySent \? outcome\.headline : 'Survey emails completed!'/);
  assert.match(source, /alert: \{ color: outcome\.color \},/);
});
