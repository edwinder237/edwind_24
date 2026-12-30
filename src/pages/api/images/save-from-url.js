import { putImageToR2 } from '../../../lib/r2-client-cloudflare';
import { createHandler } from '../../../lib/api/createHandler';
import { readFolder, readPlacePhotoRequest, fetchPlacePhoto, imageKey } from '../../../lib/images/safeImages';

/**
 * POST /api/images/save-from-url
 *
 * Saves a place photo (as the place picker sends it: /api/maps/photo?...)
 * into image storage. Only Google's place photo service is contacted.
 */
export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const folder = readFolder(req.body?.prefix ?? 'places', ['places']);
    const photo = readPlacePhotoRequest(req.body?.imageUrl);

    const { bytes, contentType } = await fetchPlacePhoto(photo, { apiKey: process.env.GOOGLE_MAPS_API_KEY });
    const result = await putImageToR2(imageKey(folder, req.orgContext.organizationId, contentType), bytes, contentType);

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
