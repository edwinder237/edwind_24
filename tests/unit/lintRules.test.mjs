// Run with: node --test tests/unit/lintRules.test.mjs
// ESLint's recommended rules, the rules of React hooks and the key of a list item, as errors over
// every file in src. The rules that still find something today are listed in NOT_YET: that list may
// only get shorter. Missing names have their own test (missingNames.test.mjs).
//
// The setup is here and not in .eslintrc.json, because the build lints with that file as soon as
// it holds something.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Rules that still find something in src, with what they find today. Only gets shorter.
const NOT_YET = {
  'no-unused-vars': 'names defined and never used: by area, after MUI 6',
  'no-empty': 'empty blocks',
  'no-control-regex': 'patterns that match control characters on purpose',
  'no-prototype-builtins': 'obj.hasOwnProperty(...)',
  'no-case-declarations': 'declarations directly in a case',
  'no-useless-escape': 'escapes that change nothing',
  'no-self-assign': 'a page reload written as location.href = location.href',
  'no-extra-semi': 'a stray semicolon',
  'no-sparse-arrays': 'an empty slot on purpose, to skip the whole match: src/lib/signup/signupLimits.js',
};

const config = (off) => ({
  cwd: ROOT,
  useEslintrc: false,
  allowInlineConfig: false,
  overrideConfig: {
    root: true,
    extends: ['eslint:recommended'],
    plugins: ['react', 'react-hooks'],
    parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
    env: { browser: true, node: true, es2022: true },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react/jsx-key': 'error',
      // A name used only in JSX counts as used
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'error',
      // Checked by missingNames.test.mjs, with its own list
      'no-undef': 'off',
      ...Object.fromEntries(off.map((rule) => [rule, 'off'])),
    },
  },
});

const strict = new ESLint(config(Object.keys(NOT_YET)));
const everything = new ESLint(config([]));
const describe = (messages) => messages.map(({ line, ruleId, message }) => `line ${line} (${ruleId}): ${message}`);

test('the check finds a hook out of order, a key twice, a list item without a key, and unreachable code', async () => {
  const found = async (code) => (await strict.lintText(code, { filePath: path.join(ROOT, 'src/example.js') }))[0].messages.map((m) => m.ruleId);
  assert.deepEqual(await found("import { useEffect } from 'react';\nexport default function Menu({ hidden }) {\n  if (hidden) return null;\n  useEffect(() => {}, []);\n  return null;\n}"), ['react-hooks/rules-of-hooks']);
  assert.deepEqual(await found("import { useMemo } from 'react';\nexport default function Picker() {\n  const style = (c) => useMemo(() => c, [c]);\n  return style(1);\n}"), ['react-hooks/rules-of-hooks']);
  assert.deepEqual(await found('export const a = { summary: 1, summary: 2 };'), ['no-dupe-keys']);
  assert.deepEqual(await found('export const List = ({ items }) => <ul>{items.map((item) => <li>{item}</li>)}</ul>;'), ['react/jsx-key']);
  assert.deepEqual(await found('export function f() { return 1; console.log(2); }'), ['no-unreachable']);
  assert.deepEqual(await found("import { useEffect } from 'react';\nexport default function Menu({ hidden }) {\n  useEffect(() => {}, []);\n  if (hidden) return null;\n  return <ul>{[1].map((n) => <li key={n}>{n}</li>)}</ul>;\n}"), []);
});

test('no file in src breaks a rule of the check', async () => {
  const results = await strict.lintFiles(['src/**/*.{js,jsx}']);
  assert.ok(results.length > 900, `only ${results.length} files were read`);
  const broken = results.filter((result) => result.messages.length)
    .map((result) => [path.relative(ROOT, result.filePath), describe(result.messages)]);
  assert.deepEqual(broken, []);
});

test('every rule on the NOT_YET list still finds something: the list only gets shorter', async () => {
  const results = await everything.lintFiles(['src/**/*.{js,jsx}']);
  const finding = new Set(results.flatMap((result) => result.messages.map((message) => message.ruleId)));
  for (const rule of Object.keys(NOT_YET)) assert.ok(finding.has(rule), `${rule} finds nothing any more: take it off NOT_YET`);
  // Nothing else finds anything: every other rule is already checked as an error
  assert.deepEqual([...finding].filter((rule) => !(rule in NOT_YET)), []);
});
