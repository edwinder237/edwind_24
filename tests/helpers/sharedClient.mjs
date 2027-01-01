// Finds the API routes behind sign-in that put the organization into their questions themselves: they ask the shared
// client (lib/prisma.js) or req.db.$raw, in the route's own file. A helper from another file isn't seen.
import { readdir, readFile } from 'node:fs/promises';

const withoutComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const SHARED_CLIENT = /from\s+['"][./]+\/lib\/prisma(\.js)?['"]|import\(\s*['"][./]+\/lib\/prisma(\.js)?['"]/;

/** @param {string} source */
export function usesSharedClient(source) {
  const code = withoutComments(source);
  return !/\bscope:\s*['"]public['"]/.test(code) && /\bcreateHandler\b/.test(code) && (SHARED_CLIENT.test(code) || /\.\$raw\b/.test(code));
}

/** Whether a route's file calls createHandler, and not only brings it in or mentions it. @param {string} source */
export const hasHandler = (source) => /\bcreateHandler\(/.test(withoutComments(source));

async function findRoutes(root, isOne) {
  const files = (await readdir(new URL('src/pages/api/', root), { recursive: true })).filter((file) => file.endsWith('.js')).sort();
  const found = await Promise.all(files.map(async (file) => (isOne(await readFile(new URL(`src/pages/api/${file}`, root), 'utf8')) ? [`src/pages/api/${file}`] : [])));
  return found.flat();
}

/** @param {URL} root @returns {Promise<string[]>} */
export const findRoutesOnSharedClient = (root) => findRoutes(root, usesSharedClient);

/** @param {URL} root @returns {Promise<string[]>} */
export const findRoutesWithoutHandler = (root) => findRoutes(root, (source) => !hasHandler(source));
