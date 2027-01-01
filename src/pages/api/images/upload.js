import { putImageToR2 } from '../../../lib/r2-client-cloudflare';
import { text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { readUploadedImage, imageKey } from '../../../lib/images/safeImages';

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
  // As long as a request can be: how large the picture may be is for readUploadedImage to say
  accepts: { POST: { body: { image: text('The picture', { max: 5_000_000 }) } } },
  POST: async (req, res) => {
    const { bytes, contentType } = readUploadedImage(req.body.image);

    const result = await putImageToR2(imageKey('training-recipients', req.orgContext.organizationId, contentType), bytes, contentType);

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
