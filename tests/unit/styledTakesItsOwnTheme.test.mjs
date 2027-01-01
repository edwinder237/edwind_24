// Run with: node --test tests/unit/styledTakesItsOwnTheme.test.mjs
// A styled component takes the theme by itself. Given theme={theme} by hand, Emotion passes the props on as they
// are, React freezes them in development, and MUI writes the theme into them: with `next dev` every signed-in page
// stays blank ("Cannot assign to read only property 'theme' of object"). Online nobody sees it. This reads the
// source with Next's own parser: no code is run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const swc = createRequire(import.meta.url)('next/dist/build/swc');

const walk = (node, visit) => {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((child) => walk(child, visit)); return; }
  visit(node);
  for (const key of Object.keys(node)) if (key !== 'span') walk(node[key], visit);
};
/** Whether an expression is styled(…)(…), styled(…)`…` or styled.div`…` */
const isStyled = (node) => {
  for (let n = node; n;) {
    if (n.type === 'Identifier') return n.value === 'styled';
    n = n.type === 'CallExpression' ? n.callee : n.type === 'TaggedTemplateExpression' ? n.tag : n.type === 'MemberExpression' ? n.object : null;
  }
  return false;
};
const lineOf = (code, offset) => code.slice(0, offset).split('\n').length;

async function parse(file, code) {
  const ast = await swc.parse(code, { filename: file });
  return typeof ast === 'string' ? JSON.parse(ast) : ast;
}

/** The names a file binds to a styled component, and which of them it exports (default and by name) */
function styledOf(ast) {
  const local = new Set();
  walk(ast, (node) => { if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && isStyled(node.init)) local.add(node.id.value); });
  const exported = new Set();
  walk(ast, (node) => {
    if (node.type === 'ExportDefaultExpression' && node.expression?.type === 'Identifier' && local.has(node.expression.value)) exported.add('default');
    if (node.type === 'ExportDeclaration') walk(node.declaration, (d) => { if (d.type === 'VariableDeclarator' && local.has(d.id?.value)) exported.add(d.id.value); });
    if (node.type === 'ExportNamedDeclaration' && !node.source) for (const s of node.specifiers ?? []) if (local.has(s.orig?.value)) exported.add(s.exported?.value ?? s.orig.value);
  });
  return { local, exported };
}

/** The file an import names: relative, or from src ("components/…"), with or without .js or /index.js */
function resolveImport(from, spec) {
  const dir = path.dirname(from);
  const base = spec.startsWith('.') ? path.join(dir, spec) : path.join('src', spec);
  return [`${base}.js`, path.join(base, 'index.js'), base].find((file) => existsSync(ROOT + file) && file.endsWith('.js'));
}

async function styledGivenTheme(file, code, exportsOf = new Map()) {
  const ast = await parse(file, code);
  const styled = new Set(styledOf(ast).local);
  walk(ast, (node) => {
    if (node.type !== 'ImportDeclaration') return;
    const source = resolveImport(file, node.source.value);
    const theirs = source && exportsOf.get(source);
    if (!theirs) return;
    for (const s of node.specifiers) {
      const name = s.type === 'ImportDefaultSpecifier' ? 'default' : s.imported?.value ?? s.local.value;
      if (s.type !== 'ImportNamespaceSpecifier' && theirs.has(name)) styled.add(s.local.value);
    }
  });
  const found = [];
  const base = ast.span.start; // spans count from the start of this file's text, plus an offset
  walk(ast, (node) => {
    if (node.type !== 'JSXOpeningElement' || !styled.has(node.name?.value)) return;
    if (node.attributes.some((a) => a.type === 'JSXAttribute' && a.name?.value === 'theme')) found.push(`${file}:${lineOf(code, node.span.start - base)} <${node.name.value} theme=…>`);
  });
  return found;
}

test('the check sees a styled component given the theme', async () => {
  await swc.loadBindings();
  const made = "const A = styled(B)(() => ({}));\nconst C = styled('div')`x`;\nconst D = () => null;\nexport const E = () => <><A theme={t} /><C\n theme={t}>x</C><D theme={t} /></>;\n";
  assert.deepEqual((await styledGivenTheme('made-up.js', made)).map((line) => line.replace(/:\d+/, '')), ['made-up.js <A theme=…>', 'made-up.js <C theme=…>']);
});

test('no styled component is given the theme by hand', async () => {
  await swc.loadBindings();
  const files = globSync('src/**/*.js', { cwd: ROOT });
  // Which files export a styled component, and under which names
  const exportsOf = new Map();
  for (const file of files) {
    const code = readFileSync(ROOT + file, 'utf8');
    if (!/\bstyled\b/.test(code)) continue;
    const { exported } = styledOf(await parse(file, code));
    if (exported.size) exportsOf.set(file, exported);
  }
  const found = [];
  for (const file of files) {
    const code = readFileSync(ROOT + file, 'utf8');
    if (/\btheme=\{/.test(code)) found.push(...await styledGivenTheme(file, code, exportsOf));
  }
  assert.deepEqual(found, [], 'take theme={…} away: a styled component reads the theme itself');
});
