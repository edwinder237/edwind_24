// Run with: node --test tests/unit/appVersion.test.mjs
// The menu shows the app's version from package.json, which the build writes in for __APP_VERSION__
// (next.config.js: compiler.define). This asks Next itself what it puts in the page for it, with either bundler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const { version } = require('../../package.json');
const { PHASE_PRODUCTION_SERVER } = require('next/constants');
const { default: loadConfig } = require('next/dist/server/config');
const { getDefineEnv } = require('next/dist/build/define-env');

test('the page gets the version as it is in package.json, without quotes of its own', async () => {
  const config = await loadConfig(PHASE_PRODUCTION_SERVER, ROOT, { silent: true });
  for (const isTurbopack of [true, false]) {
    const defines = getDefineEnv({
      isTurbopack, config, dev: false, distDir: '.next', projectPath: ROOT, isClient: true, isEdgeServer: false, isNodeServer: false,
      clientRouterFilters: undefined, fetchCacheKeyPrefix: '', hasRewrites: false, middlewareMatchers: undefined, omitNonDeterministic: true, rewrites: undefined
    });
    const code = defines.__APP_VERSION__; // what the bundler writes in place of __APP_VERSION__
    assert.equal(typeof code, 'string', 'defined');
    assert.equal(new Function(`return (${code});`)(), version, `${isTurbopack ? 'Turbopack' : 'webpack'}: the page shows v${version}`);
  }
  assert.match(version, /^\d+\.\d+\.\d+/);
});
