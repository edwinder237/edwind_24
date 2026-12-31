// Takes a picture of every key screen of a built app, in light and dark mode,
// wide and on a phone, with made-up data on this machine. How to run it:
// docs/operations.md, "Checks".
//   node tests/pictures/take.mjs <label> [--app <another copy of the app>] [--only roles,users] [--port 4180]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { requireLocalDatabase, databaseAddress } from './localDatabase.mjs';
import { SCREENS } from './screens.mjs';
import madeUp from './madeUp.cjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { values: options, positionals: [label] } = parseArgs({ allowPositionals: true, options: { app: { type: 'string' }, only: { type: 'string' }, port: { type: 'string', default: '4180' } } });
const server = requireLocalDatabase(process.env.TEST_DATABASE_URL);
if (!/^[\w-]+$/.test(label ?? '')) throw new Error('Give the pictures a name, for example: node tests/pictures/take.mjs before');
const only = options.only?.split(',');
const unknown = only?.filter((name) => !SCREENS.some((screen) => screen.name === name)) ?? [];
if (unknown.length) throw new Error(`No such screen: ${unknown.join(', ')}. The names are in tests/pictures/screens.mjs.`);
const app = path.resolve(options.app ?? path.join(HERE, '../..'));
if (!existsSync(path.join(app, '.next/BUILD_ID'))) throw new Error(`Build the app in ${app} first (npm run build).`);

const { chromium } = await import(pathToFileURL(findPlaywright()).href).then((module) => module.default);
const { DATA, createDatabase, dropDatabase } = await import('./database.mjs');
const appModule = (file) => import(pathToFileURL(path.join(app, file)).href);
// Every setting the app starts with. With only some of them saved, it shows another theme.
const { default: appSettings } = await appModule('src/config.js');
const { createSessionToken } = await appModule('src/lib/auth/sessionToken.js');

const { START, fixClock, PERSON, APP_VALUES } = madeUp;
const base = `http://127.0.0.1:${options.port}`;
const copy = `${DATA}_${process.pid}`;
let appProcess;

function findPlaywright() {
  try {
    return createRequire(import.meta.url).resolve('playwright');
  } catch {
    throw new Error('Playwright is not on this machine. Cloud sessions have it; it is not one of the project\'s packages.');
  }
}

async function startApp() {
  const log = [];
  appProcess = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', options.port], {
    cwd: app,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...APP_VALUES, DATABASE_URL: databaseAddress(server, copy), NODE_OPTIONS: `--require ${JSON.stringify(path.join(HERE, 'signInStandIn.cjs'))}` }
  });
  for (const stream of [appProcess.stdout, appProcess.stderr]) stream.on('data', (text) => log.push(String(text)));
  for (let i = 0; i < 100; i++) {
    if (appProcess.exitCode !== null) throw new Error(`The app stopped:\n${log.join('')}`);
    if (log.some((text) => /Ready in/.test(text))) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`The app did not start in 20 seconds:\n${log.join('')}`);
}

async function signInCookies() {
  const session = { name: 'edbahn_session', value: createSessionToken({ userId: PERSON.id, sessionId: 'session_local' }, { env: APP_VALUES }), url: base };
  const response = await fetch(`${base}/api/organization/initialize-session`, { method: 'POST', headers: { cookie: `${session.name}=${session.value}` } });
  const chosen = response.headers.getSetCookie().map((cookie) => /^edwind_current_org=([^;]+)/.exec(cookie)?.[1]).find(Boolean);
  if (!chosen) throw new Error(`The made-up person could not sign in (${response.status}).`);
  return [session, { name: 'edwind_current_org', value: chosen, url: base }];
}

// In the page: every visible element, its place and its look (the names are in differences.mjs)
function readElements() {
  const round = (number) => Math.round(number * 2) / 2;
  const rows = [];
  for (const element of document.querySelectorAll('body *')) {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const insideIcon = element.closest('svg') && element.tagName !== 'svg';
    if (!box.width || !box.height || style.visibility === 'hidden' || insideIcon) continue;
    const classes = [...element.classList].filter((name) => /^(Mui|fc-)/.test(name));
    const text = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent.trim()).join(' ').slice(0, 40);
    rows.push([
      [element.tagName.toLowerCase(), ...classes].join('.'), text, round(box.x), round(box.y + scrollY), round(box.width), round(box.height), style.color, style.backgroundColor, `${style.fontSize}/${style.fontWeight}/${style.lineHeight}`,
      style.padding, style.margin, style.borderWidth === '0px' ? 'none' : `${style.borderWidth} ${style.borderStyle} ${style.borderColor}`, style.borderRadius, style.boxShadow, style.opacity, style.backgroundImage.slice(0, 80)
    ]);
  }
  return rows;
}

/** Waits until the page keeps the same text, elements and height for a moment. */
async function untilStill(page) {
  let last;
  for (let i = 0, same = 0; i < 14 && same < 2; i++) {
    const now = await page.evaluate(() => [document.body.innerText.length, document.querySelectorAll('*').length, document.documentElement.scrollHeight].join());
    same = now === last ? same + 1 : 0;
    last = now;
    await page.waitForTimeout(200);
  }
}

async function takeMode(browser, cookies, mode, size) {
  const wide = size === 'wide';
  const folder = path.join(HERE, 'out', label, `${mode}-${size}`);
  mkdirSync(folder, { recursive: true });
  const viewport = wide ? { width: 1440, height: 1000 } : { width: 390, height: 844 };
  const context = await browser.newContext({
    viewport, hasTouch: !wide, isMobile: !wide, timezoneId: 'America/Toronto', locale: 'en-CA', reducedMotion: 'reduce'
  });
  await context.addInitScript(fixClock, START);
  await context.addInitScript((settings) => {
    // No fading or sliding in: text drawn halfway through differs a little from run to run
    const still = new CSSStyleSheet();
    still.replaceSync('*, *::before, *::after { transition: none !important; animation-duration: 0s !important; animation-delay: 0s !important; }');
    document.adoptedStyleSheets = [still];
    let seed = 1;
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    try { localStorage.setItem('edwind-config', JSON.stringify(settings)); } catch { /* no storage on this page */ }
  }, { ...appSettings, mode });
  await context.route((url) => url.hostname !== '127.0.0.1' && !/^(data|blob):$/.test(url.protocol), (route) => route.abort());

  const notes = [];
  let page;
  let current;
  const note = (kind, text) => notes.push({ screen: current, kind, text: text.replaceAll(base, '').replace(/\.css-[a-z0-9]+/g, '.css').slice(0, 500) });
  const openPage = async () => {
    await page?.close();
    page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('console', (message) => ['error', 'warning'].includes(message.type()) && !/ERR_FAILED/.test(message.text()) && note(`console ${message.type()}`, message.text()));
    page.on('pageerror', (error) => note('page error', String(error)));
    page.on('response', (response) => response.status() >= 400 && note(`answer ${response.status()}`, response.url().replace(/\?.*/, '')));
  };
  const settle = async (ms) => {
    await page.waitForLoadState('networkidle', { timeout: ms }).catch(() => {});
    await page.waitForTimeout(700);
  };

  for (const { name, url, steps, wideOnly, signedOut } of SCREENS) {
    if ((only && !only.includes(name)) || (wideOnly && !wide)) continue;
    current = name;
    await context.clearCookies();
    if (!signedOut) await context.addCookies(cookies);
    try {
      await openPage();
      await page.goto(base + url);
      await settle(3500);
      if (steps) {
        await steps(page);
        await settle(2500);
      }
      await page.mouse.move(0, 0);
      await untilStill(page);
      // The whole page, in a window made as tall as the page. With Playwright's own whole-page picture the app
      // sometimes rebuilt part of the screen at that moment, and an open menu was gone.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ ...viewport, height: Math.max(height, viewport.height) });
      await untilStill(page);
      await page.screenshot({ path: path.join(folder, `${name}.png`), animations: 'disabled', caret: 'hide' });
      writeFileSync(path.join(folder, `${name}.json`), JSON.stringify(await page.evaluate(readElements)));
    } catch (error) {
      note('no picture', String(error).split('\n').slice(0, 3).join(' '));
    }
  }
  if (!only) writeFileSync(path.join(folder, 'notes.json'), JSON.stringify(notes, null, 1));
  await context.close();
  const missing = notes.filter((entry) => entry.kind === 'no picture');
  console.log(`${label}, ${mode}, ${size}: ${missing.length ? `NO PICTURE of ${missing.map((entry) => `${entry.screen} (${entry.text})`).join(', ')}` : 'every picture taken'}`);
  return missing.length;
}

async function finish() {
  appProcess?.kill();
  await dropDatabase(server, copy); // the copy this run made
}

await createDatabase(server, copy, DATA).catch((error) => {
  throw /does not exist/.test(error.message) ? new Error('Make the data first: node tests/pictures/data.mjs') : error;
});
process.once('SIGINT', () => finish().finally(() => process.exit(130)));
try {
  await startApp();
  const cookies = await signInCookies();
  const browser = await chromium.launch();
  const missing = await Promise.all(['light', 'dark'].flatMap((mode) => ['wide', 'phone'].map((size) => takeMode(browser, cookies, mode, size))));
  await browser.close();
  if (missing.some(Boolean)) process.exitCode = 1;
} finally {
  await finish();
}
