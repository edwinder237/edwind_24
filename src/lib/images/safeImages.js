/**
 * Image saving rules for the two image routes and the organization's logo.
 *
 * - Folders come from a fixed list; the stored name is made here, with the
 *   organisation and a new id in it.
 * - Only real pictures are kept: JPEG, PNG, GIF or WebP, recognised by their
 *   content, never by a declared type or a file name. HTML and SVG never pass.
 * - A place photo is fetched only from Google's place photo service, over
 *   https, following redirects by hand and only to Google's photo hosts, with
 *   a time limit and a size limit.
 *
 * The network call is passed in, so unit tests can check the rules directly.
 */

import { createId } from '@paralleldrive/cuid2';
import { ValidationError } from '../errors/index.js';
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from './uploadLimit.js';

/** Folders an image may be saved in. */
export const IMAGE_FOLDERS = ['places', 'training-recipients'];

/** Largest image kept, in bytes. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Time allowed for each request to the photo service, in milliseconds. */
export const PHOTO_FETCH_TIMEOUT_MS = 10 * 1000;

/** Most redirects followed when fetching a place photo. */
export const MAX_REDIRECTS = 3;
const PHOTO_SERVICE_HOST = 'maps.googleapis.com';
const PHOTO_HOSTS = /^(maps\.googleapis\.com|lh[3-6]\.googleusercontent\.com)$/;

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

/**
 * A folder from a request, or a refusal.
 * @param {unknown} value
 * @param {string[]} allowed - The folders this route may use
 * @returns {string}
 */
export function readFolder(value, allowed) {
  if (typeof value !== 'string' || !allowed.includes(value) || !IMAGE_FOLDERS.includes(value)) {
    throw new ValidationError('Invalid image folder');
  }
  return value;
}

/**
 * The picture type of some bytes, by their content, or null.
 * @param {Uint8Array} bytes
 * @returns {'image/jpeg'|'image/png'|'image/gif'|'image/webp'|null}
 */
export function sniffImageType(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

/**
 * The stored name for an image: folder, organisation, a new random id, and
 * the extension of its real type.
 * @param {string} folder - From readFolder
 * @param {string} organizationId - From the org context
 * @param {string} contentType - From sniffImageType
 * @returns {string}
 */
export function imageKey(folder, organizationId, contentType) {
  const org = typeof organizationId === 'string' ? organizationId.replace(/[^A-Za-z0-9_-]/g, '') : '';
  if (!IMAGE_FOLDERS.includes(folder) || !org || !EXTENSIONS[contentType]) {
    throw new ValidationError('Cannot name the image');
  }
  return `${folder}/${org}/${createId()}.${EXTENSIONS[contentType]}`;
}

/** A stored name made by imageKey: nothing else may be written. */
export const IMAGE_KEY_PATTERN = /^(places|training-recipients)\/[A-Za-z0-9_-]+\/[a-z0-9]+\.(jpg|png|gif|webp)$/;

/** What an uploaded picture may be. */
const PICTURE = { maxBytes: MAX_UPLOAD_BYTES, maxLabel: MAX_UPLOAD_LABEL, types: Object.keys(EXTENSIONS), typesLabel: 'JPEG, PNG, GIF or WebP' };

/** What an organization's logo may be: smaller, and nothing that moves. */
export const LOGO = { maxBytes: 2 * 1024 * 1024, maxLabel: '2 MB', types: ['image/jpeg', 'image/png', 'image/webp'], typesLabel: 'JPEG, PNG or WebP' };

/**
 * Reads an uploaded image (a data URL or plain base64) and checks it.
 * @param {unknown} data
 * @param {typeof PICTURE} [rules]
 * @returns {{ bytes: Buffer, contentType: string, extension: string }}
 */
export function readUploadedImage(data, { maxBytes, maxLabel, types, typesLabel } = PICTURE) {
  if (typeof data !== 'string' || data.length === 0) {
    throw new ValidationError('No image data provided');
  }
  // Base64 grows data by a third: refuse early what cannot fit
  if (data.length > Math.ceil((maxBytes * 4) / 3) + 200) {
    throw new ValidationError(`Image too large: at most ${maxLabel}`);
  }
  const match = /^data:[^,]{0,100};base64,(.*)$/s.exec(data);
  const base64 = match ? match[1] : data;
  if (!/^[A-Za-z0-9+/=\r\n]*$/.test(base64)) {
    throw new ValidationError('Invalid image data');
  }
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0) {
    throw new ValidationError('Invalid image size');
  }
  if (bytes.length > maxBytes) {
    throw new ValidationError(`Image too large: at most ${maxLabel}`);
  }
  const contentType = sniffImageType(bytes);
  if (!types.includes(contentType)) {
    throw new ValidationError(`Only ${typesLabel} images`);
  }
  return { bytes, contentType, extension: EXTENSIONS[contentType] };
}

/**
 * The place photo a request asks for. Only the address the place picker
 * sends is accepted: /api/maps/photo?photoReference=...&maxWidth=...
 * @param {unknown} imageUrl
 * @returns {{ photoReference: string, maxWidth: number }}
 */
export function readPlacePhotoRequest(imageUrl) {
  if (typeof imageUrl !== 'string' || !imageUrl.startsWith('/api/maps/photo?') || imageUrl.length > 2500) {
    throw new ValidationError('Only place photos can be saved');
  }
  const params = new URLSearchParams(imageUrl.slice('/api/maps/photo?'.length));
  return readPlacePhotoQuery({ photoReference: params.get('photoReference'), maxWidth: params.get('maxWidth') }, 'Only place photos can be saved');
}

/**
 * A place photo's reference and width from a query: the reference is plain
 * id characters, the width a whole number held to 1..1600 (800 when not
 * given or not a number).
 * @param {{ photoReference?: unknown, maxWidth?: unknown }} query
 * @param {string} [message] - For the error
 * @returns {{ photoReference: string, maxWidth: number }}
 */
export function readPlacePhotoQuery(query, message = 'Invalid photo reference') {
  const photoReference = query?.photoReference;
  if (typeof photoReference !== 'string' || !/^[A-Za-z0-9_-]{10,2000}$/.test(photoReference)) {
    throw new ValidationError(message);
  }
  const rawWidth = query?.maxWidth;
  const width = typeof rawWidth === 'string' || typeof rawWidth === 'number' ? Number(rawWidth || 800) : 800;
  const maxWidth = Number.isInteger(width) ? Math.min(Math.max(width, 1), 1600) : 800;
  return { photoReference, maxWidth };
}

async function readLimited(response, limit) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    throw new ValidationError('Image too large');
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > limit) throw new ValidationError('Image too large');
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new ValidationError('Image too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

/**
 * Fetches a place photo from Google's place photo service.
 * @param {{ photoReference: string, maxWidth: number }} request - From readPlacePhotoRequest
 * @param {Object} deps
 * @param {string} deps.apiKey - The server's maps key
 * @param {Function} [deps.fetchImpl] - fetch, replaced in tests
 * @returns {Promise<{ bytes: Buffer, contentType: string }>}
 */
export async function fetchPlacePhoto({ photoReference, maxWidth }, { apiKey, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('Maps API key not configured');
  const params = new URLSearchParams({ maxwidth: String(maxWidth), photoreference: photoReference, key: apiKey });
  let url = new URL(`https://${PHOTO_SERVICE_HOST}/maps/api/place/photo?${params}`);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== 'https:' || !PHOTO_HOSTS.test(url.hostname) || url.port !== '') {
      throw new ValidationError('Photo address not allowed');
    }
    const response = await fetchImpl(url.href, {
      redirect: 'manual',
      headers: { Accept: 'image/*' },
      signal: AbortSignal.timeout(PHOTO_FETCH_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new ValidationError('Photo not available');
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) throw new ValidationError('Photo not available');
    const bytes = await readLimited(response, MAX_IMAGE_BYTES);
    const contentType = sniffImageType(bytes);
    if (!contentType) throw new ValidationError('Only JPEG, PNG, GIF or WebP images');
    return { bytes, contentType };
  }
  throw new ValidationError('Photo not available');
}
