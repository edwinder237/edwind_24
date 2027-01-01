// Run with: node --test tests/unit/sxPaletteNames.test.mjs
// In sx, a colour is a path into the palette ('primary.main', 'text.secondary') or a CSS colour. A bare palette
// name ('primary') finds the palette's whole object, not a colour, and the text or the background loses its colour.
// (Typography's own color prop is different: it takes the bare names.) This reads the source with Next's own
// parser, conditions included: no code is run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const swc = createRequire(import.meta.url)('next/dist/build/swc');
const BARE = new Set(['primary', 'secondary', 'error', 'warning', 'info', 'success']);
const COLOURS = new Set(['color', 'bgcolor', 'backgroundColor', 'borderColor']);

const walk = (node, visit) => {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((child) => walk(child, visit)); return; }
  visit(node);
  for (const key of Object.keys(node)) if (key !== 'span') walk(node[key], visit);
};
/** The texts a value can be: both sides of a condition, of || and of ?? */
const texts = (node) => {
  if (!node) return [];
  if (node.type === 'StringLiteral') return [node.value];
  if (node.type === 'ParenthesisExpression') return texts(node.expression);
  if (node.type === 'ConditionalExpression') return [...texts(node.consequent), ...texts(node.alternate)];
  if (node.type === 'BinaryExpression' && ['||', '??', '&&'].includes(node.operator)) return [...texts(node.left), ...texts(node.right)];
  return [];
};
const keyOf = (prop) => prop.key?.value ?? null;

async function bareNames(file, code) {
  let ast = await swc.parse(code, { filename: file });
  if (typeof ast === 'string') ast = JSON.parse(ast);
  const base = ast.span.start;
  const found = [];
  walk(ast, (node) => {
    if (node.type !== 'JSXAttribute' || node.name?.value !== 'sx') return;
    // every object inside sx: nested selectors, arrays and sx functions included
    walk(node.value, (inner) => {
      if (inner.type !== 'KeyValueProperty' || !COLOURS.has(keyOf(inner))) return;
      for (const text of texts(inner.value)) {
        if (BARE.has(text)) found.push(`${file}:${code.slice(0, inner.key.span.start - base).split('\n').length} ${keyOf(inner)}: '${text}'`);
      }
    });
  });
  return found;
}

test('the check sees a bare palette name, also in a condition or a selector', async () => {
  await swc.loadBindings();
  const made = `const A = () => <>
    <Box sx={{ color: 'primary' }} />
    <Box sx={{ bgcolor: on ? 'error' : 'grey.100' }} />
    <Box sx={[{ '&:hover': { borderColor: x || 'warning' } }]} />
    <Box sx={(t) => ({ backgroundColor: 'success' })} />
    <Box sx={{ color: 'primary.main', bgcolor: on ? 'text.secondary' : '#fff' }} />
    <Typography color="primary" />
  </>;`;
  const found = (await bareNames('made-up.js', made)).map((line) => line.replace(/^made-up\.js:\d+ /, ''));
  assert.deepEqual(found, ["color: 'primary'", "bgcolor: 'error'", "borderColor: 'warning'", "backgroundColor: 'success'"]);
});

test('no sx colour is a bare palette name', async () => {
  await swc.loadBindings();
  const found = [];
  for (const file of globSync('src/**/*.js', { cwd: ROOT })) {
    const code = readFileSync(ROOT + file, 'utf8');
    if (/\bsx=/.test(code)) found.push(...await bareNames(file, code));
  }
  assert.deepEqual(found, [], "in sx write 'primary.main' (or Typography's own color prop, which takes 'primary')");
});
