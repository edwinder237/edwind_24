/**
 * The organization's logo as the schedule's PDF places it: always a PNG that
 * sharp made.
 *
 * The logo comes in as data from the organization's own storage (pdfImages.js,
 * at most 512 KB). Whatever its declared type, it goes through sharp, within
 * limits: its real signature must be PNG, JPEG or WebP (so no other decoder of
 * sharp is reached), its header is read first and its width times height
 * capped, decoding is capped in pixels and time, only its first frame is
 * read, and it is resized. Only sharp's own PNG goes into the document.
 * Anything else, and any failure, gives no logo: the PDF goes without it, and
 * the email always goes out. SVG is never placed.
 *
 * Server only.
 */

/** Largest logo read, in bytes (the same as the largest image fetched). */
export const MAX_LOGO_BYTES = 512 * 1024;
/** Most pixels a logo may have: about 4000 by 4000. */
export const MAX_LOGO_PIXELS = 16_000_000;
/** Longest the change may take, in milliseconds. */
export const LOGO_TIME_LIMIT_MS = 3000;
/** The PNG is made at most this size: the logo is shown at most 118 by 53 points. */
const LOGO_BOX = { width: 600, height: 300 };

const DATA = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/;

/** The image type its first bytes show: PNG, JPEG or WebP, else null. */
export function imageSignature(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/**
 * @param {string|null} dataUrl - The logo as data, from ownLogoAsData
 * @param {Object} [limits] - For tests: other limits
 * @returns {Promise<string|null>} A PNG made by sharp, as data, or null for no logo
 */
export async function placeableLogo(dataUrl, { timeLimitMs = LOGO_TIME_LIMIT_MS, maxPixels = MAX_LOGO_PIXELS, maxBytes = MAX_LOGO_BYTES } = {}) {
  if (typeof dataUrl !== 'string') return null;
  const parts = dataUrl.match(DATA);
  if (!parts) return null;

  const bytes = Buffer.from(parts[2], 'base64');
  if (bytes.length === 0 || bytes.length > maxBytes) return null;
  // The bytes, not the declared type, decide; both must agree
  const signature = imageSignature(bytes);
  if (!signature || signature !== parts[1]) return null;

  let timer;
  try {
    const { default: sharp } = await import('sharp');
    sharp.cache(false);
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('The logo took too long')), timeLimitMs);
    });
    late.catch(() => {});
    const options = { limitInputPixels: maxPixels, pages: 1, animated: false, failOn: 'error' };

    // The header first: its format and size, before anything is decoded
    const meta = await Promise.race([sharp(bytes, options).metadata(), late]);
    if (meta.format !== signature || !(meta.width > 0) || !(meta.height > 0) || meta.width * meta.height > maxPixels) return null;

    const work = sharp(bytes, options)
      .timeout({ seconds: Math.max(1, Math.ceil(timeLimitMs / 1000)) })
      .resize({ ...LOGO_BOX, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    // Past the time limit the work's own end is not waited for, nor reported
    work.catch(() => {});
    const png = await Promise.race([work, late]);
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
