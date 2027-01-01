// Run with: node --test tests/unit/kindOf.test.mjs
// The kind of an error in a log (lib/errors/kindOf.js): its own name first, then its class's name; never a message.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const load = createRequire(import.meta.url)('../helpers/appModules.cjs');

test('the kind of an error for a log', async () => {
  const { kindOf } = await load('lib/errors/kindOf.js');
  const { ValidationError, AppError } = await load('lib/errors/index.js');
  class a extends Error {} // a class as a production build names it
  const named = Object.assign(new a('made-up'), { name: 'PrismaClientKnownRequestError' });
  assert.equal(kindOf(named), 'PrismaClientKnownRequestError', 'its own name, not the shortened class');
  assert.equal(kindOf(new a('made-up')), 'a', 'no own name: the class');
  assert.equal(kindOf(new TypeError('made-up')), 'TypeError');
  assert.equal(kindOf(new Error('made-up')), 'Error');
  assert.equal(kindOf(new ValidationError('made-up')), 'ValidationError');
  assert.equal(kindOf(new AppError('made-up')), 'AppError');
  assert.equal(kindOf(Object.assign(new a('x'), { name: 'a secret message, with spaces' })), 'a', 'a name that is a message is not taken');
  assert.equal(kindOf(Object.assign(Object.create(null), { name: 'x y' })), 'unknown');
  assert.equal(kindOf('made-up'), 'string');
  assert.equal(kindOf(null), 'object');
  assert.equal(kindOf(undefined), 'undefined');
  assert.equal(kindOf(Object.assign(Object.create(null), {}), 'Error'), 'Error', 'the fallback');
});

test('the kind of a library error that keeps its name elsewhere', async () => {
  const { kindOf } = await load('lib/errors/kindOf.js');
  class U extends Error {} // Stripe's classes, as a build names them
  assert.equal(kindOf(Object.assign(new U('made-up'), { type: 'StripeConnectionError' })), 'StripeConnectionError');
  assert.equal(kindOf(Object.assign(new U('made-up'), { type: 'card declined, says the made-up text' })), 'U', 'a type that is a message is not taken');
  assert.equal(kindOf(Object.assign(new U('made-up'), { type: 'invalid_request_error' })), 'U', 'only a name shaped like a class');
  const gaxios = Object.assign(new U('made-up'), { [Symbol.for('gaxios-gaxios-error')]: '7.1.3' });
  assert.equal(kindOf(gaxios), 'GaxiosError');
});

test('the AI service\'s errors name themselves for the log', async () => {
  const { withSdkName, AiError } = await load('lib/ai/gemini.js');
  const sdk = await import('@google/generative-ai');
  const { kindOf } = await load('lib/errors/kindOf.js');
  for (const name of ['GoogleGenerativeAIAbortError', 'GoogleGenerativeAIFetchError', 'GoogleGenerativeAIRequestInputError',
    'GoogleGenerativeAIResponseError', 'GoogleGenerativeAIError']) {
    const error = withSdkName(new sdk[name]('made-up'));
    assert.equal(kindOf(error), name);
    assert.ok(error instanceof sdk[name], 'still the same error');
  }
  const other = new Error('made-up');
  assert.equal(withSdkName(other).name, 'Error', 'another error is left as it is');
  assert.equal(kindOf(new AiError('made-up')), 'AiError');
});
