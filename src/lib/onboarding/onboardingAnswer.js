/**
 * What the browser gets once the organisation is there, the same after a sign-up and an onboarding:
 * the payment page for the chosen plan, and the cookie with the organisation they work in.
 */
import { serialize } from 'cookie';
import { encrypt } from '../crypto/index.js';
import { createCheckoutSession, getPriceIdForPlan } from '../stripe/stripeService.js';
import { reasonOf } from '../users/newUsers.js';

const ORG_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

/** Only the two plans somebody can choose by themselves */
export const toPlan = (given) => (given === 'professional' ? 'professional' : 'essential');

/** The outcome of `work`, or a failure when it isn't there in time. The work itself goes on. */
const inTime = (work, milliseconds) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Object.assign(new Error('Too late'), { code: 'took_too_long' })), milliseconds);
  work.then(resolve, reject).finally(() => clearTimeout(timer));
});

/**
 * The address of the payment page at the payment service. Null when it can't be made, or not before
 * `until`: the browser then goes to our own page for that, which tries again.
 */
export async function firstCheckout({ organizationId, planId, until }) {
  const begin = async () => {
    const priceId = await getPriceIdForPlan(planId, 'monthly');
    if (!priceId) return null;
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || `http://localhost:${process.env.PORT || 8081}`;
    const session = await createCheckoutSession({
      organizationId,
      priceId,
      successUrl: `${baseUrl}/api/subscriptions/verify-checkout?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${baseUrl}/`,
      interval: 'monthly',
      trialDays: planId === 'professional' ? 14 : 0
    });
    return session.url;
  };
  const left = until - Date.now();
  if (left <= 0) return null;
  try {
    return await inTime(begin(), left);
  } catch (error) {
    console.error('The payment page could not be made:', reasonOf(error));
    return null;
  }
}

export const organizationCookie = (organization) => serialize('edwind_current_org', encrypt({
  organizationId: organization.id,
  workosOrgId: organization.workos_org_id,
  title: organization.title,
  setAt: new Date().toISOString()
}), {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  maxAge: ORG_COOKIE_MAX_AGE,
  path: '/'
});
