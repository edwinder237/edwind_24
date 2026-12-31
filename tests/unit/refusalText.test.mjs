import assert from 'node:assert/strict';
import test from 'node:test';
import { refusalText } from '../../src/utils/refusalText.js';

const GENERAL = 'It could not be saved.';

test('a refusal is told in the words of the server', () => {
  for (const status of [400, 403, 404, 409, 429, 499]) {
    assert.equal(refusalText({ status, data: { error: 'Choose a working day.' } }, GENERAL), 'Choose a working day.');
    assert.equal(refusalText({ status, data: { message: 'In words', error: 'Short' } }, GENERAL), 'In words');
  }
});

test('a server error, a lost connection and a refusal without a reason keep the general text', () => {
  for (const failure of [
    { status: 500, data: { error: 'Internal' } }, { status: 503, data: { message: 'Down' } }, { status: 200, data: { message: 'Fine' } },
    { status: 'FETCH_ERROR', error: 'TypeError: Failed to fetch' }, { status: 'PARSING_ERROR', originalStatus: 502, data: '<html>' },
    { status: 400 }, { status: 400, data: {} }, { status: 400, data: '' }, new Error('Something'), 'Network error occurred', undefined, null
  ]) assert.equal(refusalText(failure, GENERAL), GENERAL, JSON.stringify(failure));
});
