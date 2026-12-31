// Finds server code that logs a whole error object: console.error/warn/log/info
// whose last argument is an error variable (error, err, e, fooError...).
// A whole error can carry a database's or provider's values in its message.
// Also finds logs of an error's message or stack (error.message,
// err?.stack...): the stack's first line repeats the message.
import { readdir, readFile } from 'node:fs/promises';

export const SERVER_FOLDERS = ['src/pages/api', 'src/lib', 'src/services'];
const ERROR_NAME = /^(e|ex|err|error|exception|[A-Za-z_$][\w$]*(Error|Err|error|err))$/;
const CALL = /console\.(error|warn|log|info)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g;

/** The top-level arguments of a call, split on commas outside brackets and strings. */
function lastArgument(args) {
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < args.length; i += 1) {
    const c = args[i];
    if (quote) { if (c === quote && args[i - 1] !== '\\') quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if ('([{'.includes(c)) depth += 1;
    else if (')]}'.includes(c)) depth -= 1;
    else if (c === ',' && depth === 0) start = i + 1;
  }
  return args.slice(start).trim();
}

const ERROR_TEXT = /(?<![\w$.])(e|ex|err|error|exception|[A-Za-z_$][\w$]*(Error|Err|error|err))\??\.(message|stack)\b/;

/** { 'src/…/file.js': count } for every server file that logs a whole error. */
export function findWholeErrorLogs(root) {
  return countLogs(root, (args) => ERROR_NAME.test(lastArgument(args)));
}

/** { 'src/…/file.js': count } for every server file that logs an error's message or stack. */
export function findErrorMessageLogs(root) {
  return countLogs(root, (args) => ERROR_TEXT.test(args));
}

async function countLogs(root, matches) {
  const found = {};
  for (const folder of SERVER_FOLDERS) {
    let names = [];
    try { names = await readdir(new URL(`${folder}/`, root), { recursive: true }); } catch { continue; }
    for (const name of names) {
      if (!/\.(js|mjs|cjs|ts)$/.test(name)) continue;
      const path = `${folder}/${name}`;
      const text = await readFile(new URL(path, root), 'utf8');
      let count = 0;
      for (const match of text.matchAll(CALL)) {
        if (matches(match[2])) count += 1;
      }
      if (count > 0) found[path] = count;
    }
  }
  return found;
}
