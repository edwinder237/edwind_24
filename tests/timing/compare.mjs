// Compares two sets of take.mjs: node tests/timing/compare.mjs <before> <after>
import { existsSync, readFileSync } from 'node:fs';
import { changes } from './changes.mjs';

const sets = process.argv.slice(2, 4).map((label) => new URL(`./out/${label}.json`, import.meta.url));
if (sets.length < 2 || !sets.every((file) => existsSync(file))) throw new Error('Give two sets, for example: node tests/timing/compare.mjs before after');
const [before, after] = sets.map((file) => JSON.parse(readFileSync(file, 'utf8')));
const found = changes(before, after);
for (const line of found) console.log(line);
console.log(`${Object.keys(after).length} requests compared, ${found.length} to look at`);
