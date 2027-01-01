/**
 * Google Maps Places Autocomplete Proxy
 *
 * Proxies requests to Google Maps Places API for usage tracking.
 * GET /api/maps/autocomplete?input=...&sessionToken=...
 */

import { logUsage, PROVIDERS } from '../../../lib/usage/usageLogger';
import { optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { reasonOf } from '../../../lib/errors/reasonOf.js';
import { PLACES_API } from '../../../lib/constants.js';

export default createHandler({
  scope: 'org',
  accepts: {
    GET: {
      query: {
        input: text('The address'),
        sessionToken: optional(text('The search session')),
        types: optional(text('The kinds of places')),
        components: optional(text('The countries')),
      },
    },
  },
  GET: async (req, res) => {
    const { input, sessionToken, types, components } = req.query;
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
        input,
        key: apiKey
      });

      if (sessionToken) params.append('sessiontoken', sessionToken);
      if (types) params.append('types', types);
      if (components) params.append('components', components);

      const response = await fetch(
        `${PLACES_API}/autocomplete/json?${params.toString()}`
      );

      const data = await response.json();
      const durationMs = Date.now() - startTime;

      // Log usage (fire-and-forget)
      logUsage({
        provider: PROVIDERS.MAPS,
        action: 'autocomplete',
        organizationId,
        userId,
        inputSize: input.length,
        outputSize: data.predictions?.length || 0,
        durationMs,
        success: data.status === 'OK' || data.status === 'ZERO_RESULTS',
        errorCode: data.status !== 'OK' && data.status !== 'ZERO_RESULTS' ? data.status : null
      });

      return res.status(200).json(data);
    } catch (error) {
      const durationMs = Date.now() - startTime;

      // Log failed usage
      logUsage({
        provider: PROVIDERS.MAPS,
        action: 'autocomplete',
        organizationId,
        userId,
        inputSize: input.length,
        durationMs,
        success: false,
        errorCode: reasonOf(error)
      });

      logFailure('[Maps Proxy] Autocomplete error:', error, req);
      return res.status(500).json({ error: 'Maps API error', status: 'REQUEST_DENIED' });
    }
  }
});
