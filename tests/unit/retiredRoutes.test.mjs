// Run with: node --test tests/unit/retiredRoutes.test.mjs
// Debug, test, mock and unused one-off API routes retired under M1.12 stay gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';

const RETIRED = [
  'debug-session',
  'auth/test-session',
  'images/migrate-google-images',
  'images/test-setup',
  'projects/fetchEventEnrolleesAndAttendees',
  'projects/cleanup-orphaned-event-attendees',
  'projects/import-agenda-v2',
  'projects/db-update-enrollee',
  'projects/curriculum-checklist-progress',
  'projects/update-participant-role',
  'projects/queries',
];

test('retired API routes do not exist', async () => {
  for (const route of RETIRED) {
    for (const ext of ['.js', '.ts', '/index.js']) {
      const url = new URL(`../../src/pages/api/${route}${ext}`, import.meta.url);
      await assert.rejects(access(url), `${route}${ext} must not exist`);
    }
  }
});
