// Run with: node --test tests/unit/guardedScoreCardRoutes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { uncheckedMethods, projectIdReadAgain } from './helpers/routeGuardCheck.mjs';

const ROUTES = [
  'score-cards/createAssessment.js',
  'score-cards/updateAssessment.js',
  'score-cards/deleteAssessment.js',
  'score-cards/getCourseAssessments.js',
  'score-cards/getCurriculumAssessments.js',
  'score-cards/getAssessmentStatus.js',
  'score-cards/configureCurriculumOverride.js',
  'score-cards/configureProjectOverride.js',
  'score-cards/toggleAssessmentForProject.js',
  'score-cards/recordScore.js',
  'score-cards/overrideScore.js',
  'score-cards/getProjectAssessments.js',
  'score-cards/getParticipantScores.js',
  'score-cards/getAttemptHistory.js'
];

test('score-card routes: every method checks the organization before its first database call', () => {
  assert.deepEqual(uncheckedMethods(ROUTES), []);
});

test('score-card routes: the project id comes from the guard, not from the request again', () => {
  assert.deepEqual(projectIdReadAgain(ROUTES), []);
});
