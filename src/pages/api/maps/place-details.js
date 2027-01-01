/**
 * Google Maps Place Details Proxy
 *
 * Proxies requests to Google Maps Places API for usage tracking.
 * GET /api/maps/place-details?placeId=...&sessionToken=...
 */

import { logUsage, PROVIDERS } from '../../../lib/usage/usageLogger';
import { optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { reasonOf } from '../../../lib/errors/reasonOf.js';
import { PLACES_API } from '../../../lib/constants.js';

// What is asked about a place. What a question costs depends on this list, so the request doesn't choose it
const FIELDS = 'place_id,formatted_address,name,geometry,address_components,types,photos';

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { placeId: text('The place'), sessionToken: optional(text('The search session')) } },
  },
  GET: async (req, res) => {
    const { placeId, sessionToken } = req.query;
    const userId = req.cookies?.workos_user_id;
    const apiKey = process.env.GOOGLE_MAPS_API_KEY;

    const { organizationId } = req.orgContext; // the usage is counted for the one they work in

    if (!apiKey) {
      return res.status(500).json({ error: 'Maps API key not configured' });
    }

    const startTime = Date.now();

    try {
      // Build query parameters
      const params = new URLSearchParams({
        place_id: placeId,
        fields: FIELDS,
        key: apiKey
      });

      if (sessionToken) params.append('sessiontoken', sessionToken);

      const response = await fetch(
        `${PLACES_API}/details/json?${params.toString()}`
      );

      const data = await response.json();
      const durationMs = Date.now() - startTime;

      // Log usage (fire-and-forget)
      logUsage({
        provider: PROVIDERS.MAPS,
        action: 'place_details',
        organizationId,
        userId,
        inputSize: 1,
        durationMs,
        success: data.status === 'OK',
        errorCode: data.status !== 'OK' ? data.status : null
      });

      return res.status(200).json(data);
    } catch (error) {
      const durationMs = Date.now() - startTime;

      // Log failed usage
      logUsage({
        provider: PROVIDERS.MAPS,
        action: 'place_details',
        organizationId,
        userId,
        inputSize: 1,
        durationMs,
        success: false,
        errorCode: reasonOf(error)
      });

      logFailure('[Maps Proxy] Place details error:', error, req);
      return res.status(500).json({ error: 'Maps API error', status: 'REQUEST_DENIED' });
    }
  }
});
