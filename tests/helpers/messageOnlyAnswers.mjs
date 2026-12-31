// Finds the answers that say no with a `message` but without `error`, the shape routes had
// before src/lib/api/errorShape.js. createHandler adds the `error`, so nobody misses it; the
// code of a route should say it by itself.
// Counted, where the status is or can be 400 or higher:
// - res.status(status).json({ ... })
// - { status, body: { ... } }, the answer a helper makes for a route
// Not seen: a body that is put together elsewhere, or that takes in other fields with `...`.
import { readdir, readFile } from 'node:fs/promises';
import { Linter } from 'eslint';

export const SERVER_FOLDERS = ['src/pages/api', 'src/lib', 'src/services'];
const RULE = 'message-only-answer';

const nameOf = (property) => (property.type === 'Property' && !property.computed ? property.key.name ?? property.key.value : null);
const valueOf = (object, name) => object.properties.find((property) => nameOf(property) === name)?.value;

/** False only when every value the status can have is lower than 400. */
function canRefuse(status) {
  if (status?.type === 'Literal') return !(status.value < 400);
  if (status?.type === 'ConditionalExpression') return canRefuse(status.consequent) || canRefuse(status.alternate);
  return true;
}

const isMessageOnly = (body) => body?.type === 'ObjectExpression'
  && Boolean(valueOf(body, 'message')) && !valueOf(body, 'error')
  && !body.properties.some((property) => property.type !== 'Property');

const linter = new Linter();
linter.defineRule(RULE, {
  create: (context) => ({
    CallExpression(node) {
      const { callee } = node;
      if (callee.type !== 'MemberExpression' || callee.property.name !== 'json') return;
      const inner = callee.object;
      if (inner.type !== 'CallExpression' || inner.callee.type !== 'MemberExpression' || inner.callee.property.name !== 'status') return;
      if (canRefuse(inner.arguments[0]) && isMessageOnly(node.arguments[0])) context.report({ node, message: 'message without error' });
    },
    ObjectExpression(node) {
      const status = valueOf(node, 'status');
      if (status && canRefuse(status) && isMessageOnly(valueOf(node, 'body'))) context.report({ node, message: 'message without error' });
    },
  }),
});

/** The lines of one file's text with such an answer. */
export function messageOnlyLines(text, filename = 'sample.js') {
  const found = linter.verify(text, {
    parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
    rules: { [RULE]: 'error' },
  }, { filename, allowInlineConfig: false });
  const unread = found.find((one) => one.fatal);
  if (unread) throw new Error(`${filename}:${unread.line} can't be read: ${unread.message}`);
  return found.map((one) => one.line);
}

/** { file: number of such answers }, for the server's folders. */
export async function findMessageOnlyAnswers(root) {
  const counts = {};
  for (const folder of SERVER_FOLDERS) {
    const names = await readdir(new URL(`${folder}/`, root), { recursive: true });
    for (const name of names.filter((one) => one.endsWith('.js')).sort()) {
      const file = `${folder}/${name}`;
      const { length } = messageOnlyLines(await readFile(new URL(encodeURI(file).replace(/[?#]/g, encodeURIComponent), root), 'utf8'), file);
      if (length > 0) counts[file] = length;
    }
  }
  return counts;
}
