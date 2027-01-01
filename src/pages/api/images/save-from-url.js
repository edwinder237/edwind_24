import { putImageToR2 } from '../../../lib/r2-client-cloudflare';
import { text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { readPlacePhotoRequest, fetchPlacePhoto, imageKey } from '../../../lib/images/safeImages';

/**
 * POST /api/images/save-from-url
 *
 * Saves a place photo (as the place picker sends it: /api/maps/photo?...)
 * into image storage. Only Google's place photo service is contacted.
 */
export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { imageUrl: text('The place photo') } } },
  POST: async (req, res) => {
    const photo = readPlacePhotoRequest(req.body.imageUrl);

    const { bytes, contentType } = await fetchPlacePhoto(photo, { apiKey: process.env.GOOGLE_MAPS_API_KEY });
    const result = await putImageToR2(imageKey('places', req.orgContext.organizationId, contentType), bytes, contentType);

    return res.status(200).json({
      success: true,
      message: 'Image uploaded successfully',
      data: {
        r2Url: result.url,
        r2Key: result.key,
        size: result.size,
        contentType: result.contentType
      }
    });
  }
});
