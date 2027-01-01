// The check of the API routes, run by scripts/lint-api-routes.sh before code goes in. It fails on a route that
// - isn't made with createHandler, which checks who asks and for which organization,
// - asks the database past req.db, which puts the organization into every question (src/lib/api/scopedDb.js), or
// - reads a request without saying in `accepts` what it reads (src/lib/api/accepts.js),
// unless it is on the list of those that do so for now. The lists may only get shorter: the unit tests next to them see
// to that (sharedClient.test.mjs, undeclaredReads.test.mjs).
import { readFileSync } from 'node:fs';
import { findRoutesOnSharedClient, findRoutesWithoutHandler } from '../tests/helpers/sharedClient.mjs';
import { findUndeclaredReads } from '../tests/helpers/undeclaredReads.mjs';

const listIn = (root, name) => JSON.parse(readFileSync(new URL(`tests/unit/${name}.json`, root), 'utf8'));

/**
 * @param {URL} root - The project's folder
 * @returns {Promise<string[]>} What is wrong, one line for each
 */
export async function lintRoutes(root) {
  const onSharedClient = new Set([...listIn(root, 'sharedClient.baseline'), ...Object.values(listIn(root, 'sharedClient.stays')).flat()]);
  const undeclared = listIn(root, 'undeclaredReads.baseline');
  const reads = Object.entries(await findUndeclaredReads(root)).map(([file, methods]) => [file, methods.split(' ').filter((method) => !undeclared[file]?.split(' ').includes(method))]);
  return [
    ...(await findRoutesWithoutHandler(root)).map((file) => `${file} isn't made with createHandler()`),
    ...(await findRoutesOnSharedClient(root)).filter((file) => !onSharedClient.has(file)).map((file) => `${file} asks the shared client or req.db.$raw: use req.db`),
    ...reads.filter(([, methods]) => methods.length > 0).map(([file, methods]) => `${file} doesn't say in \`accepts\` what ${methods.join(' and ')} reads`),
  ];
}

if (import.meta.main) {
  const errors = await lintRoutes(new URL('../', import.meta.url));
  for (const error of errors) console.log(`ERROR: ${error}`);
  console.log(errors.length > 0 ? `FAILED: ${errors.length} to repair.` : 'PASSED: every API route checks who asks, for which organization and what is sent.');
  process.exitCode = errors.length > 0 ? 1 : 0;
}
