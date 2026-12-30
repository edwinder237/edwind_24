/**
 * Settings for the headless browser page that turns the schedule into a PDF.
 *
 * The page gets its HTML from this server and needs nothing else: scripts are
 * switched off and every request to somewhere else is refused. Images and
 * fonts kept on other sites are therefore left out of the PDF.
 */

/**
 * @param {string} url
 * @returns {boolean} True for content already inside the page
 */
export function isInlineResource(url) {
  return typeof url === 'string' && (url === 'about:blank' || url.startsWith('data:'));
}

/**
 * @param {Object} page - Puppeteer page (or a stand-in with the same calls)
 * @returns {Promise<void>}
 */
export async function lockDownPdfPage(page) {
  await page.setJavaScriptEnabled(false);
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (isInlineResource(request.url())) {
      request.continue();
    } else {
      request.abort();
    }
  });
}

/**
 * Launch arguments for the browser that builds the PDF. The proxy points at a
 * closed local port and nothing bypasses it, so even requests the page-level
 * rule never sees (prefetch, prerender) go nowhere.
 */
export const PDF_BROWSER_ARGS = Object.freeze([
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--proxy-server=http://127.0.0.1:9',
  '--proxy-bypass-list=<-loopback>'
]);

/** Longest the page may take to load its HTML, and to print, in milliseconds. */
export const PDF_STEP_TIMEOUT_MS = 15000;
