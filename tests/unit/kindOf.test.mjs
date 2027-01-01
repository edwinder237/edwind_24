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
