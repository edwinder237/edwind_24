import assert from 'node:assert/strict';
import test from 'node:test';
import { inOneShape } from '../../src/lib/api/errorShape.js';
import * as errors from '../../src/lib/errors/index.js';
import { answerOf, isDenied, refusalText } from '../../src/utils/refusalText.js';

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

// The app's axios rejects with the answer itself, and the answer has no status in it. Its code tells
test('the answer of the app\'s axios: a refusal is told, a failure is not, and only 401, 403 and 404 are about who asks', () => {
  const answers = [];
  for (let status = 400; status < 600; status += 1) answers.push([status, inOneShape(status, { error: 'The reason.' })]);
  for (const Kind of Object.values(errors)) {
    if (!(Kind.prototype instanceof errors.AppError)) continue;
    const error = new Kind();
    answers.push([error.statusCode, inOneShape(error.statusCode, { ...error.toJSON(), error: 'The reason.' })]);
  }
  assert.ok(answers.length > 210, 'the kinds of lib/errors are among them');
  for (const [status, answer] of answers) {
    assert.equal(refusalText(answer, GENERAL), status < 500 ? 'The reason.' : GENERAL, `${status} ${answer.code}`);
    assert.equal(isDenied(answer), [401, 403, 404].includes(status), `${status} ${answer.code}`);
  }
  assert.equal(refusalText({ error: 'Short', message: 'In words', code: 'CONFLICT' }, GENERAL), 'In words');
  for (const failure of ['Network error occurred', undefined, null, new Error('Something')]) assert.equal(isDenied(failure), false);
});

test('the answer of a fetch: a yes is given, anything else is thrown the way the reason is read', async () => {
  const tell = (data, status) => answerOf(Response.json(data, { status })).then((answer) => answer, (failure) => refusalText(failure, GENERAL));
  assert.deepEqual(await tell({ id: 5 }, 201), { id: 5 });
  assert.equal(await tell({ error: 'Choose a working day.' }, 400), 'Choose a working day.');
  assert.equal(await tell({ error: 'Internal' }, 500), GENERAL);
  for (const status of [200, 502]) {
    const noJson = answerOf(new Response('<html>', { status }));
    if (status === 200) assert.equal(await noJson, null);
    else await assert.rejects(noJson, (failure) => refusalText(failure, GENERAL) === GENERAL);
  }
});
