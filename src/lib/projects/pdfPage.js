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
