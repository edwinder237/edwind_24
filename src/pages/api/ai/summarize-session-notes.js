/**
 * AI Summarization API Route
 *
 * POST /api/ai/summarize-session-notes
 * Analyzes session notes and generates key highlights and challenges using Google Gemini AI
 */

import { LONG, listOf, number, oneOf, optional, recordOf, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { AiError, summarizeSessionNotes } from '../../../lib/ai/gemini';
import { logUsage, PROVIDERS } from '../../../lib/usage/usageLogger';
import { enforceResourceLimit, getOrgSubscription, getResourceUsage } from '../../../lib/features/subscriptionService';
import { RESOURCES, hasResourceCapacity } from '../../../lib/features/featureAccess';
import { logFailure } from '../../../lib/errors/errorLog.js';

const people = (what) => optional(number(what, { min: 0 }), { empty: 0 });

// Who was there on the day, as the journal counted them
const ATTENDANCE = recordOf('The attendance', {
  total: people('The number of people'),
  present: people('The number of people who were there'),
  late: people('The number of people who came late'),
  absent: people('The number of people who weren\'t there'),
  absentNames: optional(listOf('The list of names', text('a name'), { max: 2000 }), { empty: [] }),
});

const PARKED = recordOf('an item', {
  type: optional(text('the kind of an item')),
  title: optional(text('the title of an item', { max: LONG }), { empty: '' }),
  priority: optional(text('the priority of an item')),
  status: optional(text('the state of an item')),
});

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        sessionNotes: text('The text of the session notes', { max: LONG }),
        attendanceData: optional(ATTENDANCE),
        parkingLotItems: optional(listOf('The parking lot', PARKED, { max: 2000 })),
        tone: optional(oneOf('The tone', ['natural', 'formal', 'executive', 'custom'])),
        customTone: optional(text('The tone in your own words'), { empty: '' }),
        language: optional(oneOf('The language', ['auto', 'en', 'fr', 'es', 'pt', 'de'])),
      },
    },
  },

  POST: async (req, res) => {
    // The daily limit and the usage are the ones of the organization they work in
    const { userId, organizationId } = req.orgContext;
    const limitCheck = await enforceResourceLimit(organizationId, RESOURCES.SMART_PULSE_PER_DAY);
    if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

    // Extract session notes, attendance data, parking lot items, and AI settings from request body
    const { sessionNotes, attendanceData, parkingLotItems, tone, customTone, language } = req.body;

    // Check if session notes are empty or too short
    if (sessionNotes.trim().length < 10) {
      return res.status(400).json({
        error: 'Session notes are too short to summarize. Please add more content.'
      });
    }

    // Call Gemini AI to summarize with optional attendance, parking lot data, and AI settings
    try {
      const startTime = Date.now();
      const summary = await summarizeSessionNotes(sessionNotes, attendanceData, parkingLotItems, { tone, customTone, language });
      const durationMs = Date.now() - startTime;

      // Calculate output size for cost estimation
      const outputSize = JSON.stringify(summary).length;

      // Log usage with actual token counts from Gemini API (fire-and-forget)
      logUsage({
        provider: PROVIDERS.GEMINI,
        action: 'summarize_session_notes',
        organizationId,
        userId,
        inputSize: sessionNotes.length,
        outputSize,
        durationMs,
        success: true,
        inputTokens: summary.tokenUsage?.inputTokens,
        outputTokens: summary.tokenUsage?.outputTokens,
        totalTokens: summary.tokenUsage?.totalTokens
      });

      // Get SmartPulse remaining count for the user
      let smartPulseRemaining = null;
      if (organizationId) {
        const subscription = await getOrgSubscription(organizationId);
        const usage = await getResourceUsage(organizationId);
        if (subscription) {
          const capacity = hasResourceCapacity({
            subscription,
            resource: RESOURCES.SMART_PULSE_PER_DAY,
            currentUsage: (usage[RESOURCES.SMART_PULSE_PER_DAY] || 0) + 1 // +1 for this request
          });
          smartPulseRemaining = {
            used: capacity.current,
            limit: capacity.limit,
            remaining: capacity.available
          };
        }
      }

      // Return the generated summary
      return res.status(200).json({
        success: true,
        data: {
          keyHighlights: summary.keyHighlights,
          challenges: summary.challenges
        },
        smartPulse: smartPulseRemaining
      });

    } catch (error) {
      logFailure('[AI Summarization] Error:', error, req);

      // Determine appropriate status code based on error type
      let statusCode = 500;
      const userMessage = error instanceof AiError ? error.message : 'Failed to generate AI summary';

      // Map error messages to appropriate HTTP status codes
      if (userMessage.includes('not configured') || userMessage.includes('access denied')) {
        statusCode = 503; // Service Unavailable
      } else if (userMessage.includes('quota exceeded') || userMessage.includes('Too many requests')) {
        statusCode = 429; // Too Many Requests
      } else if (userMessage.includes('temporarily unavailable') || userMessage.includes('experiencing issues')) {
        statusCode = 503; // Service Unavailable
      } else if (userMessage.includes('timed out')) {
        statusCode = 504; // Gateway Timeout
      } else if (userMessage.includes('Unable to connect')) {
        statusCode = 502; // Bad Gateway
      }

      const errorType = statusCode === 429 ? 'rate_limit' :
                        statusCode === 503 ? 'service_unavailable' :
                        statusCode === 504 ? 'timeout' :
                        statusCode === 502 ? 'connection_error' : 'server_error';

      // Log failed usage (organizationId may not be available in error case)
      logUsage({
        provider: PROVIDERS.GEMINI,
        action: 'summarize_session_notes',
        userId: req.orgContext.userId,
        inputSize: sessionNotes.length,
        success: false,
        errorCode: errorType
      });

      // Return user-friendly error message
      return res.status(statusCode).json({
        success: false,
        error: userMessage,
        errorType
      });
    }
  }
});
