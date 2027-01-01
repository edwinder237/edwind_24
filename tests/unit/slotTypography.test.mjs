// Run with: node --test tests/unit/slotTypography.test.mjs
// ListItemText's and CardHeader's texts are Typographies reached through slotProps (primary, secondary, title,
// subheader). Since MUI 9 a Typography takes no style props of its own (fontWeight, fontSize, a colour path such as
// 'text.secondary'): they are dropped without a word. In a slot they go in its sx. Only color with a palette name
// ('primary', 'textSecondary') stays a prop. This reads the source with Next's own parser: no code is run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const swc = createRequire(import.meta.url)('next/dist/build/swc');
const SLOTS = new Set(['primary', 'secondary', 'title', 'subheader']);
const TYPOGRAPHY = new Set(['variant', 'noWrap', 'align', 'gutterBottom', 'component', 'sx', 'className', 'variantMapping',
  'children', 'id', 'style', 'role', 'title', 'color']);
const PALETTE = new Set(['primary', 'secondary', 'success', 'error', 'info', 'warning', 'textPrimary', 'textSecondary',
  'textDisabled', 'inherit']);

const walk = (node, visit) => {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((child) => walk(child, visit)); return; }
  visit(node);
  for (const key of Object.keys(node)) if (key !== 'span') walk(node[key], visit);
};
/** The texts a value can be, both sides of a condition included; null when one of them is not a plain text */
const texts = (node) => {
  if (node?.type === 'StringLiteral') return [node.value];
  if (node?.type === 'ParenthesisExpression') return texts(node.expression);
  if (node?.type === 'ConditionalExpression') {
    const [a, b] = [texts(node.consequent), texts(node.alternate)];
    return a && b ? [...a, ...b] : null;
  }
  return null;
};
const keyOf = (prop) => prop.key?.value ?? null;

async function styleProps(file, code) {
  let ast = await swc.parse(code, { filename: file });
  if (typeof ast === 'string') ast = JSON.parse(ast);
  const base = ast.span.start;
  const found = [];
  walk(ast, (node) => {
    if (node.type !== 'JSXAttribute' || node.name?.value !== 'slotProps') return;
    const slots = node.value?.expression;
    if (slots?.type !== 'ObjectExpression') return;
    for (const slot of slots.properties) {
      if (slot.type !== 'KeyValueProperty' || !SLOTS.has(keyOf(slot)) || slot.value.type !== 'ObjectExpression') continue;
      for (const prop of slot.value.properties) {
        if (prop.type !== 'KeyValueProperty') continue;
        const name = keyOf(prop);
        const fine = TYPOGRAPHY.has(name) && (name !== 'color' || texts(prop.value)?.every((text) => PALETTE.has(text)));
        if (!fine) found.push(`${file}:${code.slice(0, prop.key.span.start - base).split('\n').length} ${keyOf(slot)}.${name}`);
      }
    }
  });
  return found;
}

test('the check sees a style prop in a text slot, and leaves palette names and sx alone', async () => {
  await swc.loadBindings();
  const made = `const A = () => <>
    <ListItemText slotProps={{ primary: { variant: 'body2', fontWeight: 600 } }} />
    <ListItemText slotProps={{ secondary: { color: 'text.secondary' } }} />
    <CardHeader slotProps={{ title: { color: on ? 'primary' : 'warning.main' } }} />
    <ListItemText slotProps={{ primary: { color: 'textSecondary', sx: { fontSize: '0.75rem' } }, secondary: { noWrap: true } }} />
    <TextField slotProps={{ input: { fontWeight: 600 } }} />
  </>;`;
  const found = (await styleProps('made-up.js', made)).map((line) => line.replace(/^made-up\.js:\d+ /, ''));
  assert.deepEqual(found, ['primary.fontWeight', 'secondary.color', 'title.color']);
});

test('no text slot is given a style prop its Typography would drop', async () => {
  await swc.loadBindings();
  const found = [];
  for (const file of globSync('src/**/*.js', { cwd: ROOT })) {
    const code = readFileSync(ROOT + file, 'utf8');
    if (/slotProps=/.test(code)) found.push(...await styleProps(file, code));
  }
  assert.deepEqual(found, [], 'move it into the slot\'s sx: primary: { sx: { fontWeight: 600 } }');
});
