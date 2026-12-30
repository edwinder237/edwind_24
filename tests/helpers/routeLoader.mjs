// Node module hooks for tests that call API route handlers directly.
// - The app imports relative files without ".js" (Next.js resolves them);
//   this tries "<path>.js" and "<path>/index.js".
// - The route wrapper (createHandler) is replaced by a stand-in that returns
//   the route's methods, so a test calls a method's own code with a request
//   whose org context it chooses. The wrapper's sign-in and scope checks have
//   their own tests.
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HOISTED_STORE = new URL('../../node_modules/.pnpm/node_modules/', import.meta.url).href;
const STUB_HANDLER = new URL('./stubCreateHandler.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (/\/lib\/api\/createHandler(\.js)?$/.test(specifier)) {
    return { url: STUB_HANDLER, shortCircuit: true };
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
    const base = fileURLToPath(new URL(specifier, context.parentURL));
    if (!existsSync(base) || !/\.[cm]?js$/.test(base)) {
      for (const candidate of [`${base}.js`, `${base}/index.js`]) {
        if (existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
  }
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    // The bundler accepts a package's folder (date-fns/locale); Node wants its index file
    if (error?.code === 'ERR_UNSUPPORTED_DIR_IMPORT' && !/^[./]/.test(specifier)) return nextResolve(`${specifier}/index.js`, context);
    // A few packages reach the app only through pnpm's hoisted store, which the
    // bundler searches and Node does not; look there before giving up.
    if (error?.code !== 'ERR_MODULE_NOT_FOUND' || /^[./]/.test(specifier) || specifier.startsWith('node:')) throw error;
    return nextResolve(specifier, { ...context, parentURL: HOISTED_STORE });
  }
}
