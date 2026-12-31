// Loads the app's own files (src/) in a test the way the bundler does: "store/…" means src/store/…,
// ".js" may be left out, and screens written in JSX work. Next's own compiler does the translating.
// usage: const load = require('../helpers/appModules.cjs'); const { store } = load('store/index.js');
const { existsSync, readFileSync } = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { loadBindings, transformSync } = require('next/dist/build/swc');

const SRC = path.join(__dirname, '../../src') + path.sep;
const ready = loadBindings();
const resolve = Module._resolveFilename;
const compile = Module._extensions['.js'];

Module._resolveFilename = function (name, parent, ...rest) {
  if (!/^[./]|:/.test(name) && parent?.filename?.startsWith(SRC)) {
    const own = [`${name}.js`, `${name}/index.js`, name].map((file) => path.join(SRC, file)).find((file) => /\.js$/.test(file) && existsSync(file));
    if (own) return own;
  }
  return resolve.call(this, name, parent, ...rest);
};
Module._extensions['.js'] = function (module, file) {
  if (!file.startsWith(SRC)) return compile(module, file);
  const { code } = transformSync(readFileSync(file, 'utf8'), {
    filename: file,
    jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } }, target: 'es2022' },
    module: { type: 'commonjs' }
  });
  return module._compile(code, file);
};

module.exports = async (file) => { await ready; return require(path.join(SRC, file)); };
