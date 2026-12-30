// Run with: node --test tests/unit/printDocument.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PREVIEW_FRAME_SANDBOX, PRINT_DOCUMENT_POLICY, buildPrintDocument } from '../../src/utils/printDocument.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const META = `<meta http-equiv="Content-Security-Policy" content="${PRINT_DOCUMENT_POLICY}">`;

test('the policy lets the page show text, images and styles, and run nothing', () => {
  for (const part of ["default-src 'none'", "script-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", 'img-src https: data:', "style-src 'unsafe-inline' https:"]) {
    assert.ok(PRINT_DOCUMENT_POLICY.split('; ').includes(part), part);
  }
  assert.ok(!/unsafe-eval|script-src[^;]*(https:|\*|'unsafe-inline')/.test(PRINT_DOCUMENT_POLICY));
  assert.ok(!PRINT_DOCUMENT_POLICY.includes('"'), 'the policy sits inside a quoted attribute');
});

test('the policy is the first thing in the head, before anything it is meant to stop', () => {
  const page = '<!DOCTYPE html><html><head><script>window.ran = 1</script><title>T</title></head><body><p>Hi</p></body></html>';
  const out = buildPrintDocument(page, '<style>p{color:red}</style>');
  assert.equal(out, `<!DOCTYPE html><html><head>${META}<script>window.ran = 1</script><title>T</title><style>p{color:red}</style></head><body><p>Hi</p></body></html>`);
  assert.ok(out.indexOf(META) < out.indexOf('<script>'));
});

test('a head with attributes, or in capitals, still gets the policy first', () => {
  assert.equal(buildPrintDocument('<html><HEAD lang="en"><title>T</title></HEAD><body></body></html>'), `<html><HEAD lang="en">${META}<title>T</title></HEAD><body></body></html>`);
});

test('a page without a head is wrapped in one that has the policy', () => {
  assert.equal(buildPrintDocument('<p>Hi</p><script>x()</script>'), `<!DOCTYPE html><html><head>${META}</head><body><p>Hi</p><script>x()</script></body></html>`);
  assert.equal(buildPrintDocument(undefined), `<!DOCTYPE html><html><head>${META}</head><body></body></html>`);
  assert.equal(buildPrintDocument({ html: 'x' }), `<!DOCTYPE html><html><head>${META}</head><body></body></html>`);
});

test('the preview frame has an empty sandbox', () => {
  assert.equal(PREVIEW_FRAME_SANDBOX, '');
});

test('the schedule screen uses both', () => {
  const source = readFileSync(`${root}src/sections/apps/project-manager/Poject-page/Agenda-tab/features/scheduling/components/ScheduleExport.js`, 'utf8');
  assert.match(source, /const htmlWithPrintStyles = buildPrintDocument\(htmlContent, printStyles\);/);
  assert.match(source, /printWindow\.document\.write\(htmlWithPrintStyles\);/);
  assert.equal((source.match(/document\.write\(/g) || []).length, 1, 'nothing else is written into a window');
  assert.match(source, /<iframe\s+sandbox=\{PREVIEW_FRAME_SANDBOX\}\s+srcDoc=\{previewHtml\}/);
  assert.equal((source.match(/<iframe/g) || []).length, 1, 'every frame on this screen is sandboxed');
  assert.ok(!/dangerouslySetInnerHTML/.test(source));
});
