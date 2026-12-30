/**
 * Decides the HTTP answer for a Stripe webhook request.
 *
 * The event is processed before the answer is chosen:
 * - 200 when it was processed, or when there is nothing to do for it
 * - 500 when processing failed, so that Stripe sends the event again
 * - 400 when the signature is missing or does not verify
 *
 * Answers are generic and log lines carry identifiers only: webhook payloads
 * hold customer data and must not reach logs or response bodies.
 *
 * No direct dependency on Stripe or the database: both are passed in.
 */

/**
 * @param {Object} params
 * @param {Buffer|string} params.rawBody - Request body exactly as received
 * @param {string|undefined} params.signature - Value of the stripe-signature header
 * @param {string|undefined} params.secret - Webhook signing secret
 * @param {(rawBody: Buffer|string, signature: string, secret: string) => Object} params.constructEvent
 * @param {(event: Object) => Promise<{ outcome: string, reason?: string, note?: string }>} params.processEvent
 * @param {{ info: Function, error: Function }} [params.log]
 * @returns {Promise<{ status: number, body: Object }>}
 */
export async function handleStripeWebhookRequest({ rawBody, signature, secret, constructEvent, processEvent, log = console }) {
  if (!secret) {
    log.error('[WEBHOOK] signing secret is not configured');
    return { status: 500, body: { error: 'Webhook is not available' } };
  }

  if (!signature) {
    return { status: 400, body: { error: 'Invalid request' } };
  }

  let event;
  try {
    event = constructEvent(rawBody, signature, secret);
  } catch (error) {
    log.error('[WEBHOOK] signature check failed', { type: error?.type || error?.name });
    return { status: 400, body: { error: 'Invalid request' } };
  }

  try {
    const result = await processEvent(event);
    if (result?.outcome === 'ignored' || result?.note) {
      log.info('[WEBHOOK] nothing to do', {
        eventId: event.id,
        type: event.type,
        reason: result.reason || result.note
      });
    }
    return { status: 200, body: { received: true } };
  } catch (error) {
    log.error('[WEBHOOK] processing failed', {
      eventId: event.id,
      type: event.type,
      error: error?.name,
      code: error?.code || error?.reason || null
    });
    return { status: 500, body: { error: 'Temporary failure' } };
  }
}
