// Finds the methods of the API routes that read req.query or req.body without saying in `accepts` what they
// read (src/lib/api/accepts.js). A method counts when it reads one itself, or calls a function of the same file
// that does. Not seen: a helper from another file that gets the whole request.
import { readdir, readFile } from 'node:fs/promises';
import { Linter } from 'eslint';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const RULE = 'undeclared-reads';
const nameOf = (property) => (property.type === 'Property' && !property.computed ? property.key.name ?? property.key.value : null);
const isFunction = (node) => /Function/.test(node?.type ?? '');
const inside = (one, other) => one.range[0] >= other.range[0] && one.range[1] <= other.range[1];
const takesParts = (pattern) => pattern?.type === 'ObjectPattern' && pattern.properties.some((property) => ['query', 'body'].includes(nameOf(property)));

const linter = new Linter();
linter.defineRule(RULE, {
  create(context) {
    const reads = [];
    const calls = [];
    const routes = [];
    const functions = new Map();
    const enter = (node) => { if (takesParts(node.params[0])) reads.push(node.params[0]); };
    return {
      MemberExpression(node) {
        if (['req', 'request'].includes(node.object.name) && ['query', 'body'].includes(node.property.name)) reads.push(node);
      },
      VariableDeclarator(node) {
        if (['req', 'request'].includes(node.init?.name) && takesParts(node.id)) reads.push(node);
        if (isFunction(node.init)) functions.set(node.id.name, node.init);
      },
      FunctionDeclaration(node) { enter(node); functions.set(node.id?.name, node); },
      FunctionExpression: enter,
      ArrowFunctionExpression: enter,
      CallExpression(node) {
        calls.push(node);
        if (node.callee.name === 'createHandler' && node.arguments[0]?.type === 'ObjectExpression') routes.push(node.arguments[0]);
      },
      'Program:exit'() {
        const readsIn = (node, seen = new Set()) => {
          if (!node || seen.has(node)) return false;
          seen.add(node);
          return reads.some((one) => inside(one, node))
            || calls.some((one) => inside(one, node) && readsIn(functions.get(one.callee.name), seen));
        };
        for (const route of routes) {
          const declared = route.properties.find((property) => nameOf(property) === 'accepts')?.value.properties?.map(nameOf) ?? [];
          for (const property of route.properties) {
            const method = nameOf(property);
            if (!METHODS.includes(method) || declared.includes(method)) continue;
            // Something else than a function, such as a wrapper: then the whole file counts
            const handler = isFunction(property.value) ? property.value : functions.get(property.value.name) ?? route.parent.parent.parent;
            if (readsIn(handler)) context.report({ node: property, message: method });
          }
        }
      },
    };
  },
});

/** The methods in one file's text that read without saying what. */
export function undeclaredReads(text, filename = 'sample.js') {
  const found = linter.verify(text, {
    parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: { [RULE]: 'error' },
  }, { filename, allowInlineConfig: false });
  const unread = found.find((one) => one.fatal);
  if (unread) throw new Error(`${filename}:${unread.line} can't be read: ${unread.message}`);
  return found.map((one) => one.message);
}

/** { file: its methods }, for all API routes. */
export async function findUndeclaredReads(root) {
  const found = {};
  const names = await readdir(new URL('src/pages/api/', root), { recursive: true });
  for (const name of names.filter((one) => one.endsWith('.js')).sort()) {
    const file = `src/pages/api/${name}`;
    const methods = undeclaredReads(await readFile(new URL(encodeURI(file).replace(/[?#]/g, encodeURIComponent), root), 'utf8'), file);
    if (methods.length > 0) found[file] = methods.join(' ');
  }
  return found;
}
