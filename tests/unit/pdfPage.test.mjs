// Run with: node --test tests/unit/pdfPage.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDF_BROWSER_ARGS, PDF_STEP_TIMEOUT_MS, isInlineResource, lockDownPdfPage } from '../../src/lib/projects/pdfPage.js';

function fakePage() {
  const page = {
    calls: [],
    handlers: {},
    setJavaScriptEnabled: async value => { page.calls.push(['setJavaScriptEnabled', value]); },
    setRequestInterception: async value => { page.calls.push(['setRequestInterception', value]); },
    on: (name, handler) => { page.handlers[name] = handler; }
  };
  return page;
}

function request(url) {
  const outcome = { url, continued: 0, aborted: 0 };
  return { outcome, url: () => url, continue: () => { outcome.continued += 1; }, abort: () => { outcome.aborted += 1; } };
}

test('scripts are switched off and requests are intercepted', async () => {
  const page = fakePage();
  await lockDownPdfPage(page);
  assert.deepEqual(page.calls, [['setJavaScriptEnabled', false], ['setRequestInterception', true]]);
  assert.equal(typeof page.handlers.request, 'function');
});

test('nothing is loaded from outside the page', async () => {
  const page = fakePage();
  await lockDownPdfPage(page);

  for (const url of [
    'https://fonts.example.test/css',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost:8081/api/internal/organizations',
    'file:///etc/passwd',
    'ftp://example.test/x',
    'chrome://settings',
    'blob:https://example.test/1',
    'javascript:alert(1)'
  ]) {
    const r = request(url);
    page.handlers.request(r);
    assert.deepEqual([r.outcome.continued, r.outcome.aborted], [0, 1], `${url} must be refused`);
  }
});

test('content already inside the page is allowed', async () => {
  const page = fakePage();
  await lockDownPdfPage(page);

  for (const url of ['about:blank', 'data:image/png;base64,AAAA']) {
    const r = request(url);
    page.handlers.request(r);
    assert.deepEqual([r.outcome.continued, r.outcome.aborted], [1, 0], `${url} must be allowed`);
  }
  assert.equal(isInlineResource(undefined), false);
  assert.equal(isInlineResource('about:blank#x'), false);
});

test('the browser is started with no way out to the network', () => {
  assert.ok(PDF_BROWSER_ARGS.includes('--proxy-server=http://127.0.0.1:9'), 'everything is sent to a closed local port');
  assert.ok(PDF_BROWSER_ARGS.includes('--proxy-bypass-list=<-loopback>'), 'local addresses do not bypass it either');
  assert.ok(Object.isFrozen(PDF_BROWSER_ARGS));
  assert.ok(PDF_STEP_TIMEOUT_MS > 0 && PDF_STEP_TIMEOUT_MS <= 30000);
});
