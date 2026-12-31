// Compares two sets of pictures taken by take.mjs: node tests/pictures/compare.mjs <before> <after>
// Prints what changed and writes a page with the changed pictures side by side.
// The pictures are read by the browser that took them, so no package is needed.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { differences } from './differences.mjs';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
const [before, after] = process.argv.slice(2);
for (const label of [before, after]) if (!label || !existsSync(path.join(OUT, label))) throw new Error('Give two sets of pictures, for example: node tests/pictures/compare.mjs before after');

// In the page: the share of pixels that differ enough to see
async function comparePictures(sources) {
  const [a, b] = await Promise.all(sources.map(async (source) => {
    const picture = await createImageBitmap(await (await fetch(source)).blob());
    const canvas = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
    canvas.drawImage(picture, 0, 0);
    return canvas.getImageData(0, 0, picture.width, picture.height);
  }));
  const [width, height] = [Math.min(a.width, b.width), Math.min(a.height, b.height)];
  let different = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [i, j] = [(y * a.width + x) * 4, (y * b.width + x) * 4];
      if ([0, 1, 2].some((colour) => Math.abs(a.data[i + colour] - b.data[j + colour]) > 8)) different += 1;
    }
  }
  return { percent: (100 * different) / (width * height), size: a.width === b.width && a.height === b.height ? '' : `, size ${a.width}×${a.height} → ${b.width}×${b.height}` };
}

const read = (...file) => readFileSync(path.join(OUT, ...file));
const count = (map, key, screen) => map.set(key, { times: (map.get(key)?.times ?? 0) + 1, screen: map.get(key)?.screen ?? screen });
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await browser.newPage();
const [changes, pairs, onlyOne] = [new Map(), [], []];
let [same, renamed] = [0, 0];

for (const mode of readdirSync(path.join(OUT, before))) {
  const [old, now] = [before, after].map((label) => (existsSync(path.join(OUT, label, mode)) ? readdirSync(path.join(OUT, label, mode)).filter((file) => file.endsWith('.png')) : []));
  onlyOne.push(...old.filter((file) => !now.includes(file)).map((file) => `${before}/${mode}/${file}`), ...now.filter((file) => !old.includes(file)).map((file) => `${after}/${mode}/${file}`));
  for (const file of old.filter((name) => now.includes(name))) {
    const { percent, size } = await page.evaluate(comparePictures, [before, after].map((label) => `data:image/png;base64,${read(label, mode, file).toString('base64')}`));
    const found = differences(...[before, after].map((label) => JSON.parse(read(label, mode, file.replace('.png', '.json')))));
    const screen = `${mode}/${file.replace('.png', '')}`;
    renamed += found.renamed;
    found.changes.forEach((change) => count(changes, change, screen));
    if (percent < 0.001 && !size && !found.changes.length && !found.moved) {
      same += 1;
    } else {
      pairs.push({ mode, file, percent, summary: `${screen}: ${percent.toFixed(2)}% of the picture${size}, ${found.changes.length} changes, ${found.moved} elements moved` });
    }
  }
}
await browser.close();

pairs.sort((a, b) => b.percent - a.percent);
for (const pair of pairs) console.log(pair.summary);
console.log(`\n${same} pictures are the same, ${pairs.length} are not.`);
if (renamed) console.log(`${renamed} elements only have other class names, as after a new version of a package.`);
if (onlyOne.length) console.log(`Only in one set: ${onlyOne.join(', ')}`);
for (const [change, { times, screen }] of [...changes].sort((a, b) => b[1].times - a[1].times).slice(0, 40)) console.log(`${times} × ${change}  (${screen})`);

// Errors in the browser and refused requests that only one of the two has
const notes = [before, after].map((label) => new Set(readdirSync(path.join(OUT, label)).flatMap((mode) => (existsSync(path.join(OUT, label, mode, 'notes.json')) ? JSON.parse(read(label, mode, 'notes.json')) : [])).map((entry) => `${entry.screen}: ${entry.kind}: ${entry.text}`)));
for (const [label, mine, other] of [[before, notes[0], notes[1]], [after, notes[1], notes[0]]]) for (const entry of mine) if (!other.has(entry)) console.log(`Only in ${label}: ${entry}`);

const report = path.join(OUT, `${before}-${after}.html`);
const picture = (label, { mode, file }) => `<img src="${label}/${mode}/${file}" alt="${label}">`;
writeFileSync(report, `<!doctype html><meta charset="utf-8"><title>${before} and ${after}</title><style>body{font:16px sans-serif}div{display:grid;grid-template-columns:1fr 1fr;gap:12px}img{width:100%;border:1px solid #999}</style>${pairs.map((pair) => `<h2>${pair.summary}</h2><div>${picture(before, pair)}${picture(after, pair)}</div>`).join('') || 'Every picture is the same.'}`);
console.log(`\nSide by side: ${report}`);
