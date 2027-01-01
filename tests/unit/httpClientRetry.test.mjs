// Run with: node --test tests/unit/httpClientRetry.test.mjs
// The shared HTTP client retries reads only. A create or change is sent once,
// because the server may already have saved it before the error came back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AxiosError } from 'axios';
import axiosServices, { shouldRetry } from '../../src/utils/axios.js';

// An adapter that never reaches the network: it counts calls and fails each one.
function failingAdapter(kind) {
  const calls = { count: 0 };
  const adapter = async (config) => {
    calls.count += 1;
    if (kind === 'network') {
      throw new AxiosError('Network Error', 'ERR_NETWORK', config, {});
    }
    throw new AxiosError('Server error', 'ERR_BAD_RESPONSE', config, {}, {
      status: 503,
      statusText: 'Service Unavailable',
      data: {},
      headers: {},
      config
    });
  };
  return { adapter, calls };
}

for (const method of ['post', 'put', 'patch', 'delete']) {
  for (const kind of ['server', 'network']) {
    test(`a failed ${method.toUpperCase()} (${kind} error) is sent once`, async () => {
      const { adapter, calls } = failingAdapter(kind);
      await assert.rejects(axiosServices.request({ method, url: '/api/example', data: {}, adapter }));
      assert.equal(calls.count, 1);
    });
  }
}

const err = (method, extra = {}) => ({
  config: { method, retryCount: 0, maxRetries: 2 },
  ...extra
});

test('reads are retried on a timeout, a network error or a 5xx', () => {
  for (const method of ['get', 'head', 'options', 'GET']) {
    assert.equal(shouldRetry(err(method, { code: 'ECONNABORTED', response: undefined })), true);
    assert.equal(shouldRetry(err(method)), true);
    assert.equal(shouldRetry(err(method, { response: { status: 503 } })), true);
  }
});

test('creates and changes are never retried', () => {
  for (const method of ['post', 'put', 'patch', 'delete', 'POST']) {
    assert.equal(shouldRetry(err(method, { code: 'ECONNABORTED' })), false);
    assert.equal(shouldRetry(err(method)), false);
    assert.equal(shouldRetry(err(method, { response: { status: 503 } })), false);
  }
});

test('reads stop after the retry limit and on 4xx', () => {
  assert.equal(shouldRetry({ config: { method: 'get', retryCount: 2, maxRetries: 2 } }), false);
  assert.equal(shouldRetry(err('get', { response: { status: 404 } })), false);
  assert.equal(shouldRetry({}), false);
});

test('the page hears of a request that failed for good: where, how and with what status', async () => {
  const heard = [];
  globalThis.window = { location: { href: 'https://app.test/', origin: 'https://app.test' }, dispatchEvent: ({ detail }) => heard.push(detail) };
  const fails = (error) => axiosServices.put('/api/x', {}, { adapter: async (config) => { throw Object.assign(error, { config }); } });
  await assert.rejects(fails(Object.assign(new Error('refused'), { response: { status: 401, data: { error: 'refused' } } })), undefined);
  await assert.rejects(fails(new Error('no network')), undefined);
  delete globalThis.window;
  assert.deepEqual(heard, [{ isChange: true, status: 401 }, { isChange: true, status: null }]);
});
