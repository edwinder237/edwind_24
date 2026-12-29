import { buffer } from 'micro';
import { createHandler } from '../../../lib/api/createHandler';
import { getStripe } from '../../../lib/stripe/stripeService.js';
import { handleWebhookEvent } from '../../../lib/stripe/webhookHandlers.js';
import { handleStripeWebhookRequest } from '../../../lib/stripe/webhookRequest.js';

// Disable Next.js body parsing - we need raw body for signature verification
export const config = {
  api: {
    bodyParser: false
  }
};

export default createHandler({
  scope: 'public',
  POST: async (req, res) => {
    const rawBody = await buffer(req);

    // The event is processed before the answer, so a failure reaches Stripe and is retried
    const { status, body } = await handleStripeWebhookRequest({
      rawBody,
      signature: req.headers['stripe-signature'],
      secret: process.env.STRIPE_WEBHOOK_SECRET,
      constructEvent: (payload, signature, secret) => getStripe().webhooks.constructEvent(payload, signature, secret),
      processEvent: handleWebhookEvent
    });

    return res.status(status).json(body);
  }
});
