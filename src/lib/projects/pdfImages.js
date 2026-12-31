/**
 * Images for the schedule PDF.
 *
 * The page that prints the PDF loads nothing from outside (see pdfPage.js).
 * An image is therefore fetched here, by the server, and placed in the page
 * as data. Only one kind of address is ever fetched: a logo this organization
 * uploaded to our own storage, recognised by the exact start of its address
 * and the shape of its file name. The answer must be a small PNG, JPEG or
 * WebP, checked by its declared type, its size and its first bytes.
 *
 * The fetch function is passed in, so the unit tests run without a network.
 */

import { escapeHtml, safeHttpUrl } from '../email/safeHtml.js';
import { isOwnLogoKey } from '../organization/organizationSettings.js';
import { STORAGE_PUBLIC_BASE } from '../constants.js';

/** Where uploaded logos are served from. */
export const LOGO_STORAGE_BASE = STORAGE_PUBLIC_BASE;

/** Largest image placed in a PDF. */
export const MAX_PDF_IMAGE_BYTES = 512 * 1024;

const IMAGE_SIGNATURES = {
  'image/png': bytes => bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47,
  'image/jpeg': bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/webp': bytes =>
    bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
};

/**
 * The address of a logo this organization uploaded to our storage, or null.
 *
 * @param {unknown} url - The stored logo address
 * @param {string} organizationId - The signed-in organization
 * @param {string} [base] - Where logos are served from
 * @returns {string|null}
 */
export function ownLogoAddress(url, organizationId, base = LOGO_STORAGE_BASE) {
  if (typeof url !== 'string' || !url.startsWith(`${base}/`)) return null;
  const key = url.slice(base.length + 1);
  return isOwnLogoKey(key, organizationId) ? url : null;
}

/**
 * Fetches one image and returns it as a data address, or null when anything
 * about the answer is not as expected. Never throws.
 *
 * @param {Object} params
 * @param {string} params.url - An address already accepted by ownLogoAddress
 * @param {Function} [params.fetchImpl]
 * @param {number} [params.maxBytes]
 * @param {number} [params.timeoutMs]
 * @returns {Promise<string|null>}
 */
export async function fetchImageAsData({ url, fetchImpl = globalThis.fetch, maxBytes = MAX_PDF_IMAGE_BYTES, timeoutMs = 5000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { redirect: 'error', signal: controller.signal });
    if (!response || response.status !== 200) return null;

    const declaredType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    // Some JPEGs are stored under the older name image/jpg
    const type = declaredType === 'image/jpg' ? 'image/jpeg' : declaredType;
    const matchesType = IMAGE_SIGNATURES[type];
    if (!matchesType) return null;

    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) return null;

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > maxBytes || !matchesType(bytes)) return null;

    return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
  } catch (error) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Replaces an image's address in the page by its data. When there is no
 * usable data, the image is taken out of the page, so no address the page
 * would be refused is left in it.
 *
 * @param {string} html
 * @param {string} escapedUrl - The address exactly as it is written in the page
 * @param {string|null} dataUrl - From fetchImageAsData
 * @returns {string}
 */
export function embedImage(html, escapedUrl, dataUrl) {
  if (!escapedUrl) return html;
  const source = `src="${escapedUrl}"`;
  if (dataUrl && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(dataUrl)) {
    return html.split(source).join(`src="${dataUrl}"`);
  }
  const literal = source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html.replace(new RegExp(`<img\\b[^>]*${literal}[^>]*>`, 'gi'), '');
}

/**
 * The organization's own logo as data, or null when the stored address is not
 * one of ours or the image is not usable.
 *
 * @param {Object} params
 * @param {unknown} params.logoUrl - The stored logo address
 * @param {string} params.organizationId - The signed-in organization
 * @param {Function} [params.fetchImpl]
 * @returns {Promise<string|null>}
 */
export async function ownLogoAsData({ logoUrl, organizationId, fetchImpl }) {
  // Written out in full first, so ".." segments are resolved before the address is checked
  const address = ownLogoAddress(safeHttpUrl(logoUrl), organizationId);
  return address ? fetchImageAsData({ url: address, ...(fetchImpl ? { fetchImpl } : {}) }) : null;
}

/**
 * The schedule page for the PDF: its logo is placed in it as data, or taken
 * out when it is not ours or cannot be fetched.
 *
 * @param {Object} params
 * @param {string} params.html - The schedule page
 * @param {unknown} params.logoUrl - The stored logo address
 * @param {string} params.organizationId - The signed-in organization
 * @param {Function} [params.fetchImpl]
 * @returns {Promise<string>}
 */
export async function schedulePageForPdf({ html, logoUrl, organizationId, fetchImpl }) {
  const pageLogo = safeHttpUrl(logoUrl);
  if (!pageLogo) return html;
  return embedImage(html, escapeHtml(pageLogo), await ownLogoAsData({ logoUrl, organizationId, fetchImpl }));
}
