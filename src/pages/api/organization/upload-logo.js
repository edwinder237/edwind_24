import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { logUsage, PROVIDERS } from '../../../lib/usage/usageLogger';
import { replaceOwnOrganizationLogo } from '../../../lib/organization/organizationSettings';
import { STORAGE_BUCKET, STORAGE_PUBLIC_BASE } from '../../../lib/constants.js';

// Cloudflare R2 Configuration
const CLOUDFLARE_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID;
const R2_TOKEN = process.env.R2_TOKEN;
const BUCKET_NAME = STORAGE_BUCKET;
const PUBLIC_URL_BASE = STORAGE_PUBLIC_BASE;

export default createHandler({
  scope: 'admin',
  POST: async (req, res) => {
    const { userId: workosUserId } = req.orgContext;

    const { imageData, contentType, organizationId: requestedOrganizationId } = req.body;

    if (!imageData || !contentType) {
      return res.status(400).json({ error: 'No image data provided' });
    }

    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/svg+xml'];
    if (!allowedTypes.includes(contentType)) {
      return res.status(400).json({ error: 'Invalid image type. Only JPEG, PNG, WebP, and SVG are allowed.' });
    }

    const buffer = Buffer.from(imageData, 'base64');

    const maxSize = 2 * 1024 * 1024;
    if (buffer.length > maxSize) {
      return res.status(400).json({ error: 'Image size must be less than 2MB' });
    }

    const fileExtension = contentType.split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const objectUrl = (key) =>
      `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/r2/buckets/${BUCKET_NAME}/objects/${key}`;

    // Acts on the signed-in organization only; see organizationSettings.js
    const result = await replaceOwnOrganizationLogo({
      db: prisma,
      orgContext: req.orgContext,
      requestedId: requestedOrganizationId,
      fileExtension,
      storage: {
        publicUrlBase: PUBLIC_URL_BASE,
        put: async (key) => {
          const uploadResponse = await fetch(objectUrl(key), {
            method: 'PUT',
            headers: {
              'Authorization': `Bearer ${R2_TOKEN}`,
              'Content-Type': contentType,
            },
            body: buffer
          });

          if (!uploadResponse.ok) {
            console.error('R2 upload error:', uploadResponse.status);
            throw new Error(`Failed to upload to R2: ${uploadResponse.status}`);
          }
        },
        remove: async (key) => {
          await fetch(objectUrl(key), {
            method: 'DELETE',
            headers: {
              'Authorization': `Bearer ${R2_TOKEN}`
            }
          });
        }
      }
    });

    if (result.status === 200) {
      logUsage({
        provider: PROVIDERS.R2,
        action: 'upload_logo',
        organizationId: result.organizationId,
        userId: workosUserId,
        inputSize: buffer.length,
        success: true
      });
    }

    return res.status(result.status).json(result.body);
  }
});

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '4mb',
    },
  },
};
