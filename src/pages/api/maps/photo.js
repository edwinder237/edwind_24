/**
 * Google Maps Place Photo Proxy
 *
 * GET /api/maps/photo?photoReference=...&maxWidth=...
 * The same reading rules as saving a place photo: a plain photo reference,
 * a width held to 1..1600, Google's photo hosts only, the picture type read
 * from its content, and a size limit.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { readPlacePhotoQuery, fetchPlacePhoto } from '../../../lib/images/safeImages.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const apiKey = process.env.GOOGLE_MAPS_API_KEY;
    const request = readPlacePhotoQuery(req.query, 'photoReference parameter is required');

    if (!apiKey) {
      return res.status(500).json({ error: 'Maps API key not configured' });
    }

    const { bytes, contentType } = await fetchPlacePhoto(request, { apiKey });

    // The type read from the picture itself, never from the answer's header
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400'); // The signed-in browser keeps it for 24 hours; shared caches do not

    return res.send(bytes);
  }
});
