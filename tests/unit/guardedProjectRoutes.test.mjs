// Run with: node --test tests/unit/guardedProjectRoutes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { uncheckedMethods, projectIdReadAgain } from './helpers/routeGuardCheck.mjs';

const ROUTES = [
  'projects/instructors.js',
  'projects/parking-lot.js',
  'projects/checklist-participant-progress.js',
  'projects/training-report-data.js',
  'projects/move-participant-between-events.js',
  'projects/available-roles.js',
  'projects/db-count-enrollee.js',
  'projects/fetch-project-settings.js',
  'projects/update-project-settings.js',
  'projects/import-curriculum-schedule.js',
  'projects/[projectId]/topics.js',
  'projects/[projectId]/topics/[topicId].js',
  'projects/import-agenda.js',
  'projects/checklist-progress.js',
  'projects/updateProject.js'
];

test('project routes: every method checks the organization before its first database call', () => {
  assert.deepEqual(uncheckedMethods(ROUTES), []);
});

test('project routes: the project id comes from the guard, not from the request again', () => {
  assert.deepEqual(projectIdReadAgain(ROUTES), []);
});
