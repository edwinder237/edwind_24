// Code that uses a name nothing defines builds without a complaint and crashes
// when that line runs. This runs ESLint over every file in src, with only the
// rules that find such names.
//
// The setup is here and not in .eslintrc.json, because the build lints with
// that file as soon as it holds something.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Files with missing names that no page and no route loads. They stay as they are;
// the last test fails as soon as something loads one of them.
const UNUSED = [
  'src/hooks/usePagination copy.js',
  'src/layout/ComponentLayout/Drawer/Navigation/NavItem.js',
  'src/lib/r2-client.js',
  'src/sections/apps/project-manager/Poject-page/Agenda-tab/utils/eventFormatters.js',
];

// Names a browser defines by itself: a forgotten import or variable with one of
// these names would go unnoticed. Say `window.name` where the browser's is meant.
const BROWSER_NAMES = ['blur', 'close', 'closed', 'event', 'external', 'find', 'focus', 'frames', 'history', 'length', 'location', 'name', 'open',
  'opener', 'origin', 'parent', 'print', 'screen', 'scroll', 'status', 'stop', 'toolbar', 'top'];

const eslint = new ESLint({
  cwd: ROOT,
  useEslintrc: false,
  allowInlineConfig: false,
  overrideConfig: {
    root: true,
    parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
    env: { browser: true, node: true, es2022: true },
    // Written into the code by the build: next.config.js, compiler.define
    globals: { __APP_VERSION__: 'readonly' },
    plugins: ['react'],
    rules: { 'no-undef': 'error', 'react/jsx-no-undef': 'error', 'no-restricted-globals': ['error', ...BROWSER_NAMES] },
    // The server has none of the browser's names
    overrides: [{ files: ['src/pages/api/**', 'src/lib/**'], env: { browser: false } }],
  },
});

const describe = (messages) => messages.map(({ line, message }) => `line ${line}: ${message}`);

test('the check notices a missing name, a missing component and a file it cannot read', async () => {
  const found = async (code, filePath = 'src/example.js') => describe((await eslint.lintText(code, { filePath }))[0].messages);
  assert.deepEqual(await found('const a = 1;\nexport default () => a + b;'), ["line 2: 'b' is not defined."]);
  assert.deepEqual(await found('export default () => <Box />;'), ["line 1: 'Box' is not defined."]);
  assert.deepEqual(await found('export default () => name;'), ["line 1: Unexpected use of 'name'."]);
  assert.deepEqual(await found('export default () => window;', 'src/pages/api/example.js'), ["line 1: 'window' is not defined."]);
  assert.match((await found('const = 1;'))[0], /Parsing error/);
  assert.deepEqual(await found("import Box from 'box';\nexport default () => <Box id={window.name || process.pid} />;"), []);
});

test('every name used in src exists', async () => {
  const results = await eslint.lintFiles(['src/**/*.{js,jsx}']);
  assert.ok(results.length > 900, `only ${results.length} files were read`);
  const broken = new Map(results.filter((result) => result.messages.length)
    .map((result) => [path.relative(ROOT, result.filePath), describe(result.messages)]));

  const known = UNUSED.filter((file) => broken.delete(file));
  assert.deepEqual([...broken], [], 'these files use a name that nothing defines');
  assert.deepEqual(known, UNUSED, 'a file of the UNUSED list is fixed or gone: take it off the list');
});

test('no page and no route loads a file of the UNUSED list', () => {
  const found = (base) => [base, `${base}.js`, `${base}.jsx`, `${base}/index.js`]
    .find((file) => existsSync(file) && statSync(file).isFile());
  const queue = readdirSync(path.join(ROOT, 'src/pages'), { recursive: true })
    .map((file) => path.join(ROOT, 'src/pages', file)).filter((file) => /\.jsx?$/.test(file));
  if (found(path.join(ROOT, 'src/middleware'))) queue.push(found(path.join(ROOT, 'src/middleware')));
  const loaded = new Set(queue);

  for (const file of queue) { // grows while it runs
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*['"`]([^'"`\n]+)['"`]/g)) {
      const next = found(name.startsWith('.') ? path.resolve(path.dirname(file), name) : path.join(ROOT, 'src', name));
      if (next && /\.jsx?$/.test(next) && !loaded.has(next)) { loaded.add(next); queue.push(next); }
    }
  }

  assert.ok(loaded.size > 800, `only ${loaded.size} files were followed`);
  assert.deepEqual(UNUSED.filter((file) => loaded.has(path.join(ROOT, file))), []);
});
