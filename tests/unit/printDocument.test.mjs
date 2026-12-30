// Run with: node --test tests/unit/printDocument.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PREVIEW_FRAME_SANDBOX, PRINT_DOCUMENT_POLICY, buildPreviewDocument, buildPrintDocument } from '../../src/utils/printDocument.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const META = `<meta http-equiv="Content-Security-Policy" content="${PRINT_DOCUMENT_POLICY}">`;

test('the policy lets the page show text, images and styles, and run nothing', () => {
  for (const part of ["default-src 'none'", "script-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", 'img-src https: data:', "style-src 'unsafe-inline' https:"]) {
    assert.ok(PRINT_DOCUMENT_POLICY.split('; ').includes(part), part);
  }
  assert.ok(!/unsafe-eval|script-src[^;]*(https:|\*|'unsafe-inline')/.test(PRINT_DOCUMENT_POLICY));
  assert.ok(!PRINT_DOCUMENT_POLICY.includes('"'), 'the policy sits inside a quoted attribute');
});

test('the policy is written first, right after the doctype, before anything it is meant to stop', () => {
  const page = '<!DOCTYPE html><html><head><script>window.ran = 1</script><title>T</title></head><body><p>Hi</p></body></html>';
  const out = buildPrintDocument(page, '<style>p{color:red}</style>');
  assert.equal(out, `<!DOCTYPE html>${META}<html><head><script>window.ran = 1</script><title>T</title><style>p{color:red}</style></head><body><p>Hi</p></body></html>`);
});

test('nothing in the page can come before the policy', () => {
  const tricky = [
    '<!DOCTYPE html><!-- <head> --><script>x()</script><html><head><title>T</title></head><body></body></html>',
    '<!DOCTYPE html><html data-x="<head>"><script>x()</script><head></head><body></body></html>',
    '<!DOCTYPE html><html><header><script>x()</script></header><head></head><body></body></html>',
    '<html><HEAD lang="en"><script>x()</script></HEAD><body></body></html>',
    '<script>x()</script><p>no head at all</p>',
    '  \n<!doctype html>\n<script>x()</script>'
  ];
  for (const page of tricky) {
    const out = buildPrintDocument(page, '<style>p{}</style>');
    assert.match(out, /^<!doctype html>/i, 'the doctype stays first');
    const policyAt = out.indexOf(META);
    assert.equal(policyAt, out.match(/^<!doctype[^>]*>/i)[0].length, `the policy comes right after the doctype: ${page.slice(0, 50)}`);
    assert.ok(policyAt < out.indexOf('<script>'), 'and before the first script');
    assert.equal(out.split(META).length, 2, 'once');
  }
});

test('a page that is not text becomes an empty page with the policy', () => {
  for (const nothing of [undefined, null, 5, { html: 'x' }]) {
    assert.equal(buildPrintDocument(nothing), `<!DOCTYPE html>${META}`);
  }
});

test('a refresh tag is dropped, however it is written', () => {
  for (const tag of [
    '<meta http-equiv="refresh" content="0;url=https://evil.test/">',
    "<META HTTP-EQUIV='Refresh' CONTENT='0; URL=https://evil.test/'>",
    '<meta content="0;url=https://evil.test/" http-equiv=refresh>',
    '<meta   http-equiv = " refresh" content="5">'
  ]) {
    const out = buildPrintDocument(`<!DOCTYPE html><html><head>${tag}<title>T</title></head><body>${tag}<p>Hi</p></body></html>`);
    assert.ok(!/refresh/i.test(out), tag);
    assert.ok(out.includes('<title>T</title>') && out.includes('<p>Hi</p>'), 'the rest of the page stays');
  }
  // other meta tags stay
  assert.ok(buildPrintDocument('<!DOCTYPE html><html><head><meta charset="UTF-8"></head></html>').includes('<meta charset="UTF-8">'));
});

test('print styles go in the head when there is one, otherwise right after the policy', () => {
  assert.equal(buildPrintDocument('<p>Hi</p>', '<style>p{}</style>'), `<!DOCTYPE html>${META}<style>p{}</style><p>Hi</p>`);
});

test('the preview frame has an empty sandbox', () => {
  assert.equal(PREVIEW_FRAME_SANDBOX, '');
  // and its page gets the same policy, without a refresh tag
  const page = '<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=https://evil.test/"></head><body><p>Hi</p></body></html>';
  assert.equal(buildPreviewDocument(page), buildPrintDocument(page));
  assert.ok(!/refresh/i.test(buildPreviewDocument(page)));
});

test('the schedule screen uses both', () => {
  const source = readFileSync(`${root}src/sections/apps/project-manager/Poject-page/Agenda-tab/features/scheduling/components/ScheduleExport.js`, 'utf8');
  assert.match(source, /const htmlWithPrintStyles = buildPrintDocument\(htmlContent, printStyles\);/);
  assert.match(source, /printWindow\.document\.write\(htmlWithPrintStyles\);/);
  assert.equal((source.match(/document\.write\(/g) || []).length, 1, 'nothing else is written into a window');
  assert.match(source, /const previewDocument = useMemo\(\(\) => buildPreviewDocument\(previewHtml\), \[previewHtml\]\);/);
  assert.match(source, /<iframe\s+sandbox=\{PREVIEW_FRAME_SANDBOX\}\s+srcDoc=\{previewDocument\}/);
  assert.equal((source.match(/<iframe/g) || []).length, 1, 'every frame on this screen is sandboxed');
  assert.ok(!/dangerouslySetInnerHTML/.test(source));
});

test('a page full of unclosed tags is handled quickly', () => {
  const page = '<!DOCTYPE html>' + '<meta x '.repeat(40000) + '<p>end</p>';
  const started = process.hrtime.bigint();
  const out = buildPrintDocument(page);
  const milliseconds = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(out.endsWith('<p>end</p>'));
  assert.ok(milliseconds < 500, `took ${milliseconds.toFixed(0)} ms`);
  // and a real refresh tag among them still goes
  assert.ok(!/refresh/i.test(buildPrintDocument('<meta x <meta http-equiv="refresh" content="0"><p>ok</p>')));
});
