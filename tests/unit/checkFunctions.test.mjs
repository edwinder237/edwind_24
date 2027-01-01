// Run with: node --test tests/unit/checkFunctions.test.mjs
// The build's last step (scripts/check-functions.js): a function that lacks a file it needs, or holds a source map,
// stops the build. Made-up builds in a temporary folder; no real build is run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = path.join(ROOT, 'scripts/check-functions.js');
const { checkFunctions } = createRequire(import.meta.url)(SCRIPT);

const PNPM = 'node_modules/.pnpm/@prisma+client@6.11.1/node_modules';
const PRISMA = [`${PNPM}/@prisma/client/runtime/library.js`, `${PNPM}/.prisma/client/libquery_engine-rhel-openssl-3.0.x.so.node`];
const FONTS = ['src/lib/projects/fonts/LiberationSans-Regular.ttf', 'src/lib/projects/fonts/LiberationSans-Bold.ttf'];
const WORKER = {
  turbopack: ['.next/server/assets/pdfWorker.42-1cnfmal197.js', '.next/server/chunks/[worker thread]-src_lib_projects_pdfWorker_1rc5hhoxe1pci.js'],
  webpack: ['.next/server/chunks/schedule-pdf-worker.js']
};

/** A made-up build: each function's file list, and the files on disk (all listed files unless told otherwise) */
function made(t, { bundler = 'turbopack', lists = {}, notOnDisk = [] } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'functions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const all = {
    'pages/api/rooms.js': [...PRISMA, '.next/server/chunks/rooms.js'],
    'pages/api/participants/updateParticipant.js': [...PRISMA],
    'pages/api/projects/trainer-schedule.js': [...PRISMA, ...FONTS, ...WORKER[bundler]],
    'pages/index.js': ['.next/server/chunks/page.js'],
    ...lists
  };
  for (const [fn, files] of Object.entries(all)) {
    if (files === null) continue;
    const traceFile = path.join(root, '.next/server', `${fn}.nft.json`);
    mkdirSync(path.dirname(traceFile), { recursive: true });
    writeFileSync(traceFile, JSON.stringify({ version: 1, files: files.map((file) => path.relative(path.dirname(traceFile), path.join(root, file))) }));
    for (const file of files) {
      if (notOnDisk.includes(file)) continue;
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), '');
    }
  }
  return root;
}

const without = (files, ...gone) => files.filter((file) => !gone.includes(file));

test('a whole build passes, with either bundler', (t) => {
  assert.deepEqual(checkFunctions(made(t)), []);
  assert.deepEqual(checkFunctions(made(t, { bundler: 'webpack' })), []);
});

test('a function without the database client or engine stops the build', (t) => {
  const [library, engine] = PRISMA;
  assert.deepEqual(checkFunctions(made(t, { lists: { 'pages/api/rooms.js': [engine] } })), ['pages/api/rooms.js: the database client is missing']);
  assert.deepEqual(checkFunctions(made(t, { lists: { 'pages/api/participants/updateParticipant.js': [library] } })),
    ['pages/api/participants/updateParticipant.js: the database engine is missing']);
  // Listed, but not there
  assert.deepEqual(checkFunctions(made(t, { notOnDisk: [library] })).length, 3);
});

test('the PDF function without its worker or a font stops the build', (t) => {
  const FN = 'pages/api/projects/trainer-schedule.js';
  const whole = [...PRISMA, ...FONTS, ...WORKER.turbopack];
  assert.deepEqual(checkFunctions(made(t, { lists: { [FN]: without(whole, FONTS[1]) } })), [`${FN}: the PDF bold font is missing`]);
  assert.deepEqual(checkFunctions(made(t, { lists: { [FN]: without(whole, WORKER.turbopack[1]) } })),
    [`${FN}: missing (webpack: the PDF worker; turbopack: the PDF worker's code)`]);
  assert.deepEqual(checkFunctions(made(t, { lists: { [FN]: without(whole, ...WORKER.turbopack) } })),
    [`${FN}: missing (webpack: the PDF worker; turbopack: the PDF worker, the PDF worker's code)`]);
});

test('a function with a source map stops the build', (t) => {
  const maps = checkFunctions(made(t, { lists: { 'pages/index.js': ['.next/server/chunks/page.js', '.next/server/chunks/page.js.map'] } }));
  assert.deepEqual(maps, ['source maps in 1 function(s), such as server/pages/index.js.nft.json']);
});

test('a build that wrote no file list stops', (t) => {
  assert.deepEqual(checkFunctions(made(t, { lists: { 'pages/api/rooms.js': null } })), ['pages/api/rooms.js: the build wrote no file list']);
  const empty = mkdtempSync(path.join(tmpdir(), 'functions-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  assert.equal(checkFunctions(empty).at(-1), 'the build wrote no file lists');
});

test('run on its own, it stops the build and says what is live stays live', (t) => {
  const run = (cwd) => {
    try { return { out: execFileSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8', stdio: 'pipe' }), code: 0 }; }
    catch (error) { return { out: error.stderr, code: error.status }; }
  };
  assert.equal(run(made(t)).code, 0);
  const stopped = run(made(t, { lists: { 'pages/api/rooms.js': [PRISMA[1]] } }));
  assert.equal(stopped.code, 1);
  assert.equal(stopped.out, 'Functions: the build stops here. What is live stays live.\n  pages/api/rooms.js: the database client is missing\n');
});

test('the build ends with it, so the pull-request check and the host both run it', () => {
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(scripts.build, /^prisma generate && next build --(turbopack|webpack) && node scripts\/check-functions\.js$/);
  assert.match(readFileSync(path.join(ROOT, 'scripts/vercel-build.sh'), 'utf8'), /pnpm build/);
});
