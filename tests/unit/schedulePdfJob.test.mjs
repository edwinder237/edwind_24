// Run with: node --test tests/unit/schedulePdfJob.test.mjs
// The schedule's PDF is drawn in a worker thread with one time budget and a memory cap. Past the
// budget, out of memory, or on any failure, the worker is stopped and the caller gets a failure it
// can name; the request's own thread is never blocked. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

register('../helpers/routeLoader.mjs', import.meta.url);
const { makeSchedulePdf, loadWorkerPackages, PDF_BUDGET_MS, PDF_MEMORY_MB } = await import('../../src/lib/projects/schedulePdfJob.js');

const at = (day, hour) => new Date(Date.UTC(2027, 0, 1 + day, hour + 7)).toISOString();
const schedule = (days) => ({
  projectTitle: 'Sample', timezone: 'America/Edmonton', language: 'en', projectGroups: [], dailyFocusData: {},
  events: Array.from({ length: days }, (_, i) => ({ title: `Event ${i} with a title of a usual length`, start: at(i, 9), end: at(i, 10), event_groups: [], event_attendees: [] })),
});

/** Runs the work while counting the main thread's timer ticks: they stop when the thread is blocked. */
async function whileCounting(work) {
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 50);
  const started = Date.now();
  try {
    return { outcome: await work().then((value) => ({ value }), (error) => ({ error })), ms: Date.now() - started, ticks };
  } finally { clearInterval(timer); }
}

test('the budget and the memory cap', () => {
  assert.equal(PDF_BUDGET_MS, 7000);
  assert.equal(PDF_MEMORY_MB, 512);
});

test('a usual schedule: the PDF, from the worker', async () => {
  const pdf = await makeSchedulePdf({ params: schedule(5), logoData: null });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});

test('500 days, the most one request may name: stopped at the budget, and the main thread kept running', async () => {
  const { outcome, ms, ticks } = await whileCounting(() => makeSchedulePdf({ params: schedule(500), logoData: null }));
  assert.equal(outcome.error?.code, 'PDF_TIMEOUT', `${ms} ms`);
  assert.ok(ms >= PDF_BUDGET_MS && ms < PDF_BUDGET_MS + 1000, `${ms} ms`);
  assert.ok(ticks >= (ms / 50) * 0.7, `the main thread ticked ${ticks} times in ${ms} ms`);
});

test('a smaller budget is kept too', async () => {
  const { outcome, ms } = await whileCounting(() => makeSchedulePdf({ params: schedule(200), logoData: null }, { budgetMs: 800 }));
  assert.equal(outcome.error?.code, 'PDF_TIMEOUT');
  assert.ok(ms < 1500, `${ms} ms`);
});

test('out of memory: the worker is stopped at its cap, not the server', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pdf-worker-'));
  try {
    // A worker that keeps taking memory, as a runaway drawing would
    const greedy = path.join(dir, 'greedy.mjs');
    writeFileSync(greedy, 'const kept = [];\nfor (;;) kept.push(new Array(100000).fill({ made: Math.random() }));\n');
    const { outcome, ms } = await whileCounting(() => makeSchedulePdf({ params: schedule(1), logoData: null }, { workerFile: pathToFileURL(greedy), memoryMb: 64, budgetMs: 20000 }));
    assert.equal(outcome.error?.code, 'PDF_MEMORY', `${outcome.error?.code} after ${ms} ms`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  // and the next PDF is made as usual
  assert.equal((await makeSchedulePdf({ params: schedule(2), logoData: null })).subarray(0, 5).toString(), '%PDF-');
});

test('a worker that fails, or ends without an answer, gives a failure with a code', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pdf-worker-'));
  try {
    const throwing = path.join(dir, 'throws.mjs');
    writeFileSync(throwing, "throw new Error('made-up failure');\n");
    const silent = path.join(dir, 'silent.mjs');
    writeFileSync(silent, "// ends without answering\n");
    const answersWrong = path.join(dir, 'wrong.mjs');
    writeFileSync(answersWrong, "import { parentPort } from 'node:worker_threads';\nparentPort.postMessage({ failed: 'Error' });\n");
    for (const file of [throwing, silent, answersWrong]) {
      await assert.rejects(makeSchedulePdf({ params: schedule(1), logoData: null }, { workerFile: pathToFileURL(file) }), { code: 'PDF_FAILED' }, file);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the packages the worker loads are there', async () => {
  const [renderer, react] = await loadWorkerPackages();
  assert.equal(typeof renderer.renderToBuffer, 'function');
  assert.equal(typeof react.createElement, 'function');
});

test('after a time-out the worker has exited within a second', async () => {
  let exitedAt = null;
  let stoppedAt = null;
  const onWorker = (worker) => worker.once('exit', () => { exitedAt = Date.now(); });
  await makeSchedulePdf({ params: schedule(300), logoData: null }, { budgetMs: 800, onWorker }).catch((error) => {
    stoppedAt = Date.now();
    assert.equal(error.code, 'PDF_TIMEOUT');
  });
  const deadline = Date.now() + 1000;
  while (exitedAt === null && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(exitedAt !== null, 'the worker thread has ended');
  assert.ok(exitedAt - stoppedAt < 1000, `${exitedAt - stoppedAt} ms after the time-out`);
});

test('six ordinary schedules at once all get their PDF, one drawing at a time', async () => {
  let drawing = 0;
  let most = 0;
  const onWorker = (worker) => {
    drawing += 1;
    most = Math.max(most, drawing);
    worker.once('exit', () => { drawing -= 1; });
  };
  const started = Date.now();
  const pdfs = await Promise.all(Array.from({ length: 6 }, () => makeSchedulePdf({ params: schedule(10), logoData: null }, { onWorker })));
  for (const pdf of pdfs) assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.equal(most, 1, 'never two workers at once');
  assert.ok(Date.now() - started < PDF_BUDGET_MS, `${Date.now() - started} ms for six`);
});

test('a PDF that waits past its own budget gives up its place: the email does not wait longer', async () => {
  const slow = makeSchedulePdf({ params: schedule(400), logoData: null }, { budgetMs: 3000 }).catch((error) => error.code);
  const started = Date.now();
  const waiting = await makeSchedulePdf({ params: schedule(2), logoData: null }, { budgetMs: 500 }).catch((error) => error.code);
  assert.equal(waiting, 'PDF_TIMEOUT');
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
  await slow;
  // and the line goes on
  assert.equal((await makeSchedulePdf({ params: schedule(2), logoData: null })).subarray(0, 5).toString(), '%PDF-');
});

test('the worker gets none of the server\'s environment', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const dir = mkdtempSync(path.join(tmpdir(), 'pdf-worker-env-'));
  process.env.MADE_UP_SECRET_FOR_TEST = 'made-up';
  try {
    const peek = path.join(dir, 'peek.mjs');
    writeFileSync(peek, "import { parentPort } from 'node:worker_threads';\nparentPort.postMessage({ failed: Object.keys(process.env).join(',') || 'none' });\n");
    let seen;
    await makeSchedulePdf({ params: schedule(1), logoData: null }, { workerFile: pathToFileURL(peek), onWorker: (worker) => worker.once('message', (m) => { seen = m.failed; }) }).catch(() => {});
    assert.equal(seen, 'none');
  } finally {
    delete process.env.MADE_UP_SECRET_FOR_TEST;
    rmSync(dir, { recursive: true, force: true });
  }
});
