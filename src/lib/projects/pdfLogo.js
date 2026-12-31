/**
 * The organization's logo as the schedule's PDF can place it: PNG or JPEG data.
 *
 * The logo comes in as data from the organization's own storage (pdfImages.js:
 * PNG, JPEG or WebP, at most 512 KB). PNG and JPEG are placed as they are.
 * A WebP logo is turned into a PNG with sharp, within limits: its size in
 * bytes, its number of pixels, the time it may take, and only its first
 * frame. Anything else, and any failure, gives no logo: the PDF goes without
 * it, and the email always goes out. SVG is never placed.
 *
 * Server only.
 */

/** Largest WebP turned into a PNG, in bytes (the same as the largest image fetched). */
export const MAX_WEBP_BYTES = 512 * 1024;
/** Most pixels a WebP may have: about 4000 by 4000. */
export const MAX_WEBP_PIXELS = 16_000_000;
/** Longest the change may take, in milliseconds. */
export const WEBP_TIME_LIMIT_MS = 3000;
/** The PNG is made at most this size: the logo is shown at most 118 by 53 points. */
const LOGO_BOX = { width: 600, height: 300 };

const PLACEABLE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/;
const WEBP = /^data:image\/webp;base64,([A-Za-z0-9+/]+=*)$/;

/**
 * @param {string|null} dataUrl - The logo as data, from ownLogoAsData
 * @param {Object} [limits] - For tests: other limits
 * @returns {Promise<string|null>} PNG or JPEG data, or null for no logo
 */
export async function placeableLogo(dataUrl, { timeLimitMs = WEBP_TIME_LIMIT_MS, maxPixels = MAX_WEBP_PIXELS, maxBytes = MAX_WEBP_BYTES } = {}) {
  if (typeof dataUrl !== 'string') return null;
  if (PLACEABLE.test(dataUrl)) return dataUrl;
  const webp = dataUrl.match(WEBP);
  if (!webp) return null;

  const bytes = Buffer.from(webp[1], 'base64');
  if (bytes.length === 0 || bytes.length > maxBytes) return null;

  let timer;
  try {
    const { default: sharp } = await import('sharp');
    sharp.cache(false);
    const work = sharp(bytes, { limitInputPixels: maxPixels, pages: 1, animated: false, failOn: 'error' })
      .timeout({ seconds: Math.max(1, Math.ceil(timeLimitMs / 1000)) })
      .resize({ ...LOGO_BOX, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    // Past the time limit the work's own end is not waited for, nor reported
    work.catch(() => {});
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('The logo took too long')), timeLimitMs);
    });
    const png = await Promise.race([work, late]);
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
