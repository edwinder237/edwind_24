import { createId } from '@paralleldrive/cuid2';
import { logUsage, PROVIDERS } from './usage/usageLogger';
import { IMAGE_KEY_PATTERN } from './images/safeImages.js';
import { logFailure } from './errors/errorLog.js';
import { STORAGE_BUCKET, STORAGE_PUBLIC_BASE } from './constants.js';

// Cloudflare R2 Configuration
const CLOUDFLARE_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID;
const R2_TOKEN = process.env.R2_TOKEN;
const BUCKET_NAME = STORAGE_BUCKET;
const PUBLIC_URL_BASE = STORAGE_PUBLIC_BASE;

// Optimized file extension mapping
const CONTENT_TYPE_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg'
};

/**
 * Store checked image bytes under a name made by imageKey (src/lib/images/safeImages.js).
 * Only such names are accepted.
 * Errors carry no storage detail; the detail stays in the server log.
 * @param {string} key - From imageKey
 * @param {Buffer} bytes - Checked image bytes
 * @param {string} contentType - From sniffImageType
 * @returns {Promise<{url: string, key: string, size: number, contentType: string}>}
 */
export async function putImageToR2(key, bytes, contentType) {
  if (typeof key !== 'string' || !IMAGE_KEY_PATTERN.test(key)) {
    throw new Error('Refusing to store an image under this name');
  }
  const uploadResponse = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/r2/buckets/${BUCKET_NAME}/objects/${key}`,
    {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${R2_TOKEN}`,
        'Content-Type': contentType,
      },
      body: bytes,
      signal: AbortSignal.timeout(30000)
    }
  );

  if (!uploadResponse.ok) {
    console.error(`[R2] Image store failed with status ${uploadResponse.status}`);
    logUsage({ provider: PROVIDERS.R2, action: 'upload', success: false, errorCode: `status_${uploadResponse.status}` });
    throw new Error('Image could not be stored');
  }

  logUsage({ provider: PROVIDERS.R2, action: 'upload', inputSize: bytes.length, success: true });
  return { url: `${PUBLIC_URL_BASE}/${key}`, key, size: bytes.length, contentType };
}

/**
 * Upload an image from a URL to R2 bucket using Cloudflare API
 * @param {string} imageUrl - The source image URL (e.g., Google Maps image)
 * @param {string} prefix - Optional prefix for the filename (default: 'images')
 * @returns {Promise<{url: string, key: string, etag?: string}>} - The R2 URL and metadata
 */
export async function uploadImageToR2(imageUrl, prefix = 'images') {
  if (!imageUrl || typeof imageUrl !== 'string') {
    throw new Error('Invalid image URL provided');
  }

  try {
    // Fetch image with optimized headers and timeout
    const fetchResponse = await fetch(imageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; EDBAHN/1.0; +https://edwind.app)',
        'Accept': 'image/*',
        'Cache-Control': 'no-cache'
      },
      signal: AbortSignal.timeout(30000)
    });
    
    if (!fetchResponse.ok) {
      const statusText = fetchResponse.status === 403 
        ? 'Image URL expired or access forbidden' 
        : fetchResponse.statusText;
      throw new Error(`HTTP ${fetchResponse.status}: ${statusText}`);
    }

    const imageBuffer = await fetchResponse.arrayBuffer();
    const contentType = fetchResponse.headers.get('content-type') || 'image/jpeg';
    const fileSize = imageBuffer.byteLength;
    
    // Validate image size (max 10MB)
    if (fileSize > 10 * 1024 * 1024) {
      throw new Error(`Image too large: ${Math.round(fileSize / 1024 / 1024)}MB (max 10MB)`);
    }
    
    // Generate unique filename
    const fileExtension = CONTENT_TYPE_EXTENSIONS[contentType] || 'jpg';
    const key = `${prefix}/${createId()}.${fileExtension}`;
    
    // Upload to R2 using Cloudflare API
    const uploadResponse = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/r2/buckets/${BUCKET_NAME}/objects/${key}`,
      {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${R2_TOKEN}`,
          'Content-Type': contentType,
        },
        body: imageBuffer
      }
    );

    if (!uploadResponse.ok) {
      const errorText = await uploadResponse.text();
      throw new Error(`R2 upload failed (${uploadResponse.status}): ${errorText}`);
    }

    const publicUrl = `${PUBLIC_URL_BASE}/${key}`;

    // Log R2 usage (fire-and-forget)
    logUsage({
      provider: PROVIDERS.R2,
      action: 'upload',
      inputSize: fileSize,
      success: true
    });

    return {
      url: publicUrl,
      key: key,
      etag: uploadResponse.headers.get('etag'),
      size: fileSize,
      contentType
    };

  } catch (error) {
    logFailure('❌ R2 upload failed:', error);
    // Log failed upload
    logUsage({
      provider: PROVIDERS.R2,
      action: 'upload',
      success: false,
      errorCode: error.message?.substring(0, 100)
    });
    throw new Error(`Failed to upload image to R2: ${error.message}`);
  }
}

/**
 * Upload a base64 image directly to R2 bucket
 * @param {string} base64Data - Base64 encoded image data (with or without data URL prefix)
 * @param {string} prefix - Optional prefix for the filename (default: 'images')
 * @param {string} fileName - Optional original filename for extension detection
 * @returns {Promise<{url: string, key: string, etag?: string}>} - The R2 URL and metadata
 */
export async function uploadBase64ImageToR2(base64Data, prefix = 'images', fileName = null) {
  if (!base64Data || typeof base64Data !== 'string') {
    throw new Error('Invalid base64 data provided');
  }

  try {
    // Extract base64 data and mime type
    let mimeType = 'image/jpeg';
    let base64String = base64Data;
    
    // Check if it's a data URL and extract the actual base64 data
    const matches = base64Data.match(/^data:([A-Za-z-+/]+);base64,(.+)$/);
    if (matches && matches.length === 3) {
      mimeType = matches[1];
      base64String = matches[2];
    }
    
    // Convert base64 to buffer
    const buffer = Buffer.from(base64String, 'base64');
    const fileSize = buffer.byteLength;
    
    // Validate image size (max 10MB)
    if (fileSize > 10 * 1024 * 1024) {
      throw new Error(`Image too large: ${Math.round(fileSize / 1024 / 1024)}MB (max 10MB)`);
    }
    
    // Determine file extension
    let fileExtension = CONTENT_TYPE_EXTENSIONS[mimeType] || 'jpg';
    if (fileName) {
      const ext = fileName.split('.').pop()?.toLowerCase();
      if (ext && ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg'].includes(ext)) {
        fileExtension = ext;
      }
    }
    
    // Generate unique filename
    const key = `${prefix}/${createId()}.${fileExtension}`;
    
    // Upload to R2 using Cloudflare API
    const uploadResponse = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/r2/buckets/${BUCKET_NAME}/objects/${key}`,
      {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${R2_TOKEN}`,
          'Content-Type': mimeType,
        },
        body: buffer
      }
    );

    if (!uploadResponse.ok) {
      const errorText = await uploadResponse.text();
      throw new Error(`R2 upload failed (${uploadResponse.status}): ${errorText}`);
    }

    const publicUrl = `${PUBLIC_URL_BASE}/${key}`;

    // Log R2 usage (fire-and-forget)
    logUsage({
      provider: PROVIDERS.R2,
      action: 'upload_base64',
      inputSize: fileSize,
      success: true
    });

    return {
      url: publicUrl,
      key: key,
      etag: uploadResponse.headers.get('etag'),
      size: fileSize,
      contentType: mimeType
    };

  } catch (error) {
    logFailure('❌ R2 base64 upload failed:', error);
    // Log failed upload
    logUsage({
      provider: PROVIDERS.R2,
      action: 'upload_base64',
      success: false,
      errorCode: error.message?.substring(0, 100)
    });
    throw new Error(`Failed to upload base64 image to R2: ${error.message}`);
  }
}

/**
 * Upload multiple images to R2 bucket with concurrency control
 * @param {Array<string>} imageUrls - Array of source image URLs
 * @param {string} prefix - Optional prefix for filenames (default: 'images')
 * @param {number} concurrency - Maximum concurrent uploads (default: 3)
 * @returns {Promise<Array<{url: string, key: string} | null>>} - Array of R2 upload results
 */
export async function uploadMultipleImagesToR2(imageUrls, prefix = 'images', concurrency = 3) {
  if (!Array.isArray(imageUrls) || imageUrls.length === 0) {
    return [];
  }

  // Process uploads in batches to avoid overwhelming the API
  const results = [];
  for (let i = 0; i < imageUrls.length; i += concurrency) {
    const batch = imageUrls.slice(i, i + concurrency);
    const batchPromises = batch.map(async (url, index) => {
      try {
        return await uploadImageToR2(url, prefix);
      } catch (error) {
        logFailure(`❌ Batch upload ${i + index + 1}/${imageUrls.length} failed:`, error);
        return null;
      }
    });
    
    const batchResults = await Promise.all(batchPromises);
    results.push(...batchResults);
  }
  
  return results;
}

/**
 * Delete an image from R2 bucket
 * @param {string} key - The R2 key of the image to delete
 * @returns {Promise<boolean>} - Success status
 */
export async function deleteImageFromR2(key) {
  if (!key || typeof key !== 'string') {
    throw new Error('Invalid key provided for deletion');
  }

  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/r2/buckets/${BUCKET_NAME}/objects/${key}`,
      {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${R2_TOKEN}`
        }
      }
    );

    if (response.ok) {
      return true;
    } else {
      console.error(`❌ Failed to delete image: ${key} (${response.status})`);
      return false;
    }
  } catch (error) {
    logFailure('❌ Error deleting image:', error);
    return false;
  }
}

/**
 * Check if an image exists in R2 bucket
 * @param {string} key - The R2 key to check
 * @returns {Promise<boolean>} - Whether the image exists
 */
export async function imageExistsInR2(key) {
  if (!key || typeof key !== 'string') {
    return false;
  }

  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/r2/buckets/${BUCKET_NAME}/objects/${key}`,
      {
        method: 'HEAD',
        headers: {
          'Authorization': `Bearer ${R2_TOKEN}`
        }
      }
    );

    return response.ok;
  } catch (error) {
    logFailure('❌ Error checking image existence:', error);
    return false;
  }
}