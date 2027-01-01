// Run with: node --test tests/unit/noDecisionByClassName.test.mjs
// A production build shortens class names (a class ValidationError can be called "a"), but not a name an error
// sets for itself. So code decides by instanceof, by a code, or by a name the error sets itself, never by its
// class's name; logs take the kind with lib/errors/kindOf.js. This reads the source: no code is run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const files = globSync('src/**/*.{js,jsx,mjs,cjs}', { cwd: ROOT });
const read = (file) => readFileSync(ROOT + file, 'utf8');

// Names set by the platform or by a library on its own errors (they don't come from a class's name)
const SET_ELSEWHERE = new Set([
  'AbortError', 'TimeoutError', 'TypeError', 'RangeError', 'SyntaxError', // the platform (DOMException, built-ins)
  'rate_limit_exceeded', // the mail service's answer
  'PrismaClientKnownRequestError', 'PrismaClientUnknownRequestError', 'PrismaClientValidationError',
  'PrismaClientInitializationError', 'PrismaClientRustPanicError' // Prisma sets this.name on each
]);

test('nothing reads a class\'s own name except the log\'s kindOf', () => {
  const readers = files.filter((file) => file !== 'src/lib/errors/kindOf.js' && /constructor\s*\??\.\s*name\b/.test(read(file)));
  assert.deepEqual(readers, [], 'decide by instanceof or a code; for a log use kindOf from lib/errors/kindOf.js');
});

test('a decision by an error\'s name uses a name the error sets itself', () => {
  const setHere = new Set(files.flatMap((file) => [...read(file).matchAll(/this\.name\s*=\s*['"]([\w$]+)['"]/g)].map(([, name]) => name)));
  const unknown = [];
  for (const file of files) {
    for (const [, name] of read(file).matchAll(/\.name\s*[!=]==?\s*['"]([\w$]+)['"]/g)) {
      if (/Error$|_exceeded$|^Abort/.test(name) && !setHere.has(name) && !SET_ELSEWHERE.has(name)) unknown.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(unknown, [], 'that name comes from a class\'s name, which a build shortens: set it with this.name = \'…\', or decide by instanceof');
});

test('every error of the app writes its own name', () => {
  const unnamed = [];
  for (const file of files) {
    const code = read(file);
    for (const [, name] of code.matchAll(/class (\w+) extends (\w*Error)\b/g)) {
      if (!new RegExp(`this\\.name = '${name}'`).test(code)) unnamed.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(unnamed, [], 'a build shortens the class\'s name in the log: write this.name = \'<the class>\' in its constructor');
});
