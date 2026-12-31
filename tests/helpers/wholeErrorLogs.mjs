// Finds server code that logs an error in a way that can carry a database's
// or provider's values:
// - the whole error, wherever it stands in the call: a bare argument,
//   `${error}`, 'x' + error, String(error), JSON.stringify(error),
//   { error }, { ...error }, error.cause, result.error, or .catch(console.error)
// - its message or stack (the stack's first line repeats the message), or
//   a provider's reply (error.response.data, error.rawData...)
// Calls looked at: console.* and logger.*. Error names: e, err, error,
// fooError... and any name a catch gives in the same file.
// Safe and not counted: reasonOf(error), errorFacts(error), a code, a
// status or a name (error.code, error.response.status).
import { readdir, readFile } from 'node:fs/promises';

export const SERVER_FOLDERS = ['src/pages/api', 'src/lib', 'src/services'];
// Pages whose server part logs
export const SERVER_PAGES = ['src/pages/callback.js'];
const ERROR_NAME = /^(e|ex|err|error|exception|[A-Za-z_$][\w$]*(Error|Err|error|err))$/;
const LOG_CALL = /(?<![\w$])(?:console|logger)\.(?:error|warn|log|info|debug)\s*\(/g;
const PASSED_LOGGER = /\.catch\(\s*(?:console|logger)\.\w+\s*\)/g;
const CATCH_NAMES = [
  /catch\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/g,
  /\.catch\(\s*(?:async\s+)?\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>/g,
  /\.catch\(\s*(?:async\s+)?function\s*\w*\s*\(\s*([A-Za-z_$][\w$]*)/g,
];
const SAFE_CALL = /(?<![\w$.])(?:reasonOf|errorFacts|logFailure)\s*\(/g;
const TEXT_PROPS = new Set(['message', 'stack', 'toString']);
const REPLY_PROPS = new Set(['response', 'data', 'body', 'rawData', 'meta', 'errors', 'details']);
const SAFE_LEAVES = new Set(['status', 'statusCode', 'code', 'name', 'type', 'length', 'modelName']);

/** Where the call that opens at `open` (the index of its "(") closes, skipping strings and comments. */
function closingParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') { i = endOfString(text, i); continue; }
    if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); if (i < 0) return -1; continue; }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i + 2) + 1; if (i <= 0) return -1; continue; }
    if (c === '(') depth += 1;
    else if (c === ')') { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}

/** The index of a string's closing quote; a template's ${...} parts are skipped as code. */
function endOfString(text, start) {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === quote) return i;
    if (quote === '`' && text[i] === '$' && text[i + 1] === '{') {
      let depth = 0;
      for (i += 1; i < text.length; i += 1) {
        if (text[i] === '"' || text[i] === "'" || text[i] === '`') { i = endOfString(text, i); continue; }
        if (text[i] === '{') depth += 1;
        else if (text[i] === '}') { depth -= 1; if (depth === 0) break; }
      }
    }
  }
  return text.length;
}

/** The code of a call's arguments: the words inside strings become spaces, a template's ${...} stays. */
function codeOnly(args) {
  let out = '';
  for (let i = 0; i < args.length; i += 1) {
    const c = args[i];
    if (c !== '"' && c !== "'" && c !== '`') { out += c; continue; }
    const end = endOfString(args, i);
    if (c !== '`') { out += `${c}${' '.repeat(Math.max(0, end - i - 1))}${c}`; i = end; continue; }
    // A template: keep its ${...} parts as code
    out += '`';
    for (let j = i + 1; j < end; j += 1) {
      if (args[j] === '\\') { out += '  '; j += 1; continue; }
      if (args[j] === '$' && args[j + 1] === '{') {
        let depth = 0;
        let k = j + 1;
        for (; k < end; k += 1) {
          if (args[k] === '{') depth += 1;
          else if (args[k] === '}') { depth -= 1; if (depth === 0) break; }
        }
        out += ` (${codeOnly(args.slice(j + 2, k))}) `.padEnd(k - j + 1, ' ');
        j = k;
        continue;
      }
      out += ' ';
    }
    out += '`';
    i = end;
  }
  return out;
}

/** How a call's arguments use the error names: { whole, text } as booleans. */
function uses(args, names) {
  const code = codeOnly(args);
  const found = { whole: false, text: false };
  // Inside reasonOf(...), errorFacts(...) or logFailure(...) an error is safe
  const safe = [...code.matchAll(SAFE_CALL)].map((call) => {
    const open = call.index + call[0].length - 1;
    return [open, closingParen(code, open)];
  });
  // Not after a single dot (a property); after a spread (...error) it counts
  const reference = /(?<![\w$])(?<![^.]\.)(?<!^\.)([A-Za-z_$][\w$]*)((?:\s*\??\.\s*[A-Za-z_$][\w$]*|\[[^\]]*\])*)/g;
  for (const match of code.matchAll(reference)) {
    const [whole, name, chain] = match;
    // A failure inside an answer: result.error
    const isInside = !names(name) && /\.\s*error\s*$/.test(chain);
    if (!names(name) && !isInside) continue;
    const before = code.slice(0, match.index);
    const after = code.slice(match.index + whole.length);
    if (safe.some(([open, close]) => match.index > open && (close < 0 || match.index < close))) continue;
    // typeof error; a class: instanceof TypeError, new SaveError(...)
    if (/(typeof|instanceof|new)\s+$/.test(before)) continue;
    // An object's key, not a value: { error: 'Could not save' }
    if (!chain && /^\s*:/.test(after) && /[{,]\s*$/.test(before)) continue;
    const props = [...chain.matchAll(/[A-Za-z_$][\w$]*/g)].map(([prop]) => prop);
    if (isInside || props.length === 0) {
      // A test of the error, not the error logged: error instanceof X, error && ..., error ? a : b
      if (/^\s*(instanceof\b|===|!==|==|!=|&&|\?(?!\.))/.test(after)) continue;
      found.whole = true;
    } else if (props.at(-1) === 'cause') {
      found.whole = true;
    } else if (props.some((prop) => TEXT_PROPS.has(prop))) {
      found.text = true;
    } else if (props.some((prop) => REPLY_PROPS.has(prop)) && !SAFE_LEAVES.has(props.at(-1))) {
      found.text = true;
    }
  }
  return found;
}

/** Counts per file: { whole: {file: n}, text: {file: n} }. */
async function scan(root) {
  const counts = { whole: {}, text: {} };
  const paths = [];
  for (const folder of SERVER_FOLDERS) {
    try { paths.push(...(await readdir(new URL(`${folder}/`, root), { recursive: true })).map((file) => `${folder}/${file}`)); } catch { /* no such folder */ }
  }
  for (const path of [...paths, ...SERVER_PAGES]) {
    if (/\.(js|mjs|cjs|ts)$/.test(path)) {
      const text = await readFile(new URL(path, root), 'utf8').catch(() => '');
      const caught = new Set(CATCH_NAMES.flatMap((pattern) => [...text.matchAll(pattern)].map(([, name]) => name)));
      const names = (name) => ERROR_NAME.test(name) || caught.has(name);
      let whole = [...text.matchAll(PASSED_LOGGER)].length;
      let textLogs = 0;
      for (const call of text.matchAll(LOG_CALL)) {
        const open = call.index + call[0].length - 1;
        const close = closingParen(text, open);
        if (close < 0) continue;
        const found = uses(text.slice(open + 1, close), names);
        if (found.whole) whole += 1;
        if (found.text) textLogs += 1;
      }
      if (whole > 0) counts.whole[path] = whole;
      if (textLogs > 0) counts.text[path] = textLogs;
    }
  }
  return counts;
}

/** { 'src/…/file.js': count } for every server file that logs a whole error. */
export async function findWholeErrorLogs(root) {
  return (await scan(root)).whole;
}

/** { 'src/…/file.js': count } for every server file that logs an error's message, stack or a provider's reply. */
export async function findErrorMessageLogs(root) {
  return (await scan(root)).text;
}
