// Run with: node --test tests/unit/guardedEventRoutes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { uncheckedMethods, projectIdReadAgain } from './helpers/routeGuardCheck.mjs';

const ROUTES = [
  'events/[eventId]/index.js',
  'events/get-progress.js',
  'events/save-module-progress.js',
  'events/reset-module-progress.js',
  'events/sync-course-progress.js',
  'events/fetchBySubOrganization.js',
  'groups/assign-curriculum.js',
  'groups/remove-curriculum.js',
  'groups/fetch-group-curriculums.js',
  'groups/fetch-available-curriculums.js',
  'groups/calculate-progress.js',
  'groups/clear-progress-cache.js',
  'participants/checklist-items.js',
  'participants/learning-activities.js',
  'training-recipients/fetch-participants.js',
  'projects/updateAttendanceStatus.js'
];

test('event, group and participant routes: every method checks the organization before its first database call', () => {
  assert.deepEqual(uncheckedMethods(ROUTES), []);
});

test('event, group and participant routes: the project id comes from the guard, not from the request again', () => {
  assert.deepEqual(projectIdReadAgain(ROUTES), []);
});
