import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { logUsage, PROVIDERS } from '../../../lib/usage/usageLogger';
import { replaceOwnOrganizationLogo } from '../../../lib/organization/organizationSettings';
import { LOGO, readUploadedImage } from '../../../lib/images/safeImages';
import { STORAGE_PUBLIC_BASE, storageApiAddress } from '../../../lib/constants.js';

// Cloudflare R2 Configuration
const CLOUDFLARE_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID;
const R2_TOKEN = process.env.R2_TOKEN;
const PUBLIC_URL_BASE = STORAGE_PUBLIC_BASE;

export default createHandler({
  scope: 'admin',
  POST: async (req, res) => {
    const { userId: workosUserId } = req.orgContext;

    // The type is read from the picture itself: what the browser says it is, isn't asked
    const { bytes, contentType, extension } = readUploadedImage(req.body?.imageData, LOGO);
    const objectUrl = (key) =>
      `${storageApiAddress(CLOUDFLARE_ACCOUNT_ID)}/objects/${key}`;

    // Acts on the signed-in organization only; see organizationSettings.js
    const result = await replaceOwnOrganizationLogo({
      db: prisma,
      orgContext: req.orgContext,
      requestedId: req.body.organizationId,
      fileExtension: extension,
      storage: {
        publicUrlBase: PUBLIC_URL_BASE,
        put: async (key) => {
          const uploadResponse = await fetch(objectUrl(key), {
            method: 'PUT',
            headers: {
              'Authorization': `Bearer ${R2_TOKEN}`,
              'Content-Type': contentType,
            },
            body: bytes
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
        inputSize: bytes.length,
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
