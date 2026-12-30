import { putImageToR2 } from '../../../lib/r2-client-cloudflare';
import { createHandler } from '../../../lib/api/createHandler';
import { readFolder, readUploadedImage, imageKey } from '../../../lib/images/safeImages';

export const config = {
  api: {
    bodyParser: {
      // The host's own limit for a request body; the picture itself may be
      // at most MAX_UPLOAD_BYTES (3 MB), checked in readUploadedImage
      sizeLimit: '4.5mb',
    },
  },
};

/**
 * POST /api/images/upload
 *
 * Saves an uploaded picture (base64 or a data URL) into image storage.
 * Only JPEG, PNG, GIF and WebP, recognised by content; the name is made here.
 */
export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const folder = readFolder(req.body?.prefix ?? 'training-recipients', ['training-recipients']);
    const { bytes, contentType } = readUploadedImage(req.body?.image);

    const result = await putImageToR2(imageKey(folder, req.orgContext.organizationId, contentType), bytes, contentType);

    res.status(200).json({
      success: true,
      message: 'Image uploaded successfully',
      data: {
        r2Key: result.key,
        r2Url: result.url,
        size: result.size,
        contentType: result.contentType
      }
    });
  }
});
