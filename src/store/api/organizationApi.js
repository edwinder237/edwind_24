import { useState } from 'react';
import { projectApi } from './projectApi';
import { fetchUser } from '../reducers/user';
import { isHalfAnswer } from '../sessionWatch';

// ==============================|| THE ORGANISATION AND ITS SUBSCRIPTION ||============================== //
//
// The same rules as the project answers (projectApi.js). The organisation settings page shows one answer about
// the organisation (its card on top and the General tab) and one about its subscription (the card on top,
// Billing and Usage): a change names the answer it changed, so every part of the page shows the same.
//
// The signed-in person (store/reducers/user) also holds the organisation's name and the subscription the
// screens use to show or hide what the plan includes. After a change to either it is asked for again.
// The server decides what somebody may do, as before: no answer here is used as a permission.

const ORGANIZATION = 'Organization';
const BILLING = 'Billing'; // the subscription, the payment method and the invoices: Stripe changes them together
const SUB_ORGANIZATIONS = 'SubOrganizations'; // their tab shows how many the plan allows

/**
 * The signed-in person, asked for again quietly: fetchUser itself would show the page's loader while it waits
 * (the page closes and opens again), and sign the person out if the answer fails. Here the new answer only
 * replaces the old one, and a failed one, or one without the database, leaves it as it was.
 */
export const personRefreshed = () => async (dispatch) => {
  const question = dispatch(organizationApi.endpoints.getSignedInPerson.initiate(undefined, { forceRefetch: true }));
  try {
    const person = await question.unwrap();
    // Without its database the server answers only half: the person stays as they were, and the page with them
    if (!isHalfAnswer(person)) dispatch(fetchUser.fulfilled(person, 'refreshed after a change'));
  } catch {
    // The person as they were: the next page load asks again
  } finally {
    question.unsubscribe();
  }
};

/** The signed-in person is asked for again after a saved change to the organisation or the subscription */
const personAskedAgain = async (_, { dispatch, queryFulfilled }) => {
  try {
    await queryFulfilled;
  } catch {
    return; // Not saved: nothing changed
  }
  dispatch(personRefreshed());
};

/** What a saved change answered, shown at once in the organisation answer */
const showSaved = async ({ dispatch, queryFulfilled }, part) => {
  try {
    const { data } = await queryFulfilled;
    dispatch(organizationApi.util.updateQueryData('getOrganization', undefined, (shown) => {
      const saved = shown && part(data, shown);
      if (saved) Object.assign(shown, saved);
    }));
  } catch {
    // Not saved: the old one stays
  }
};

const change = (builder, url, tags, onQueryStarted) => builder.mutation({
  query: (body) => ({ url, method: 'POST', body }),
  invalidatesTags: tags,
  ...(onQueryStarted && { onQueryStarted })
});

export const organizationApi = projectApi.enhanceEndpoints({ addTagTypes: [ORGANIZATION, BILLING, 'Plans', SUB_ORGANIZATIONS] }).injectEndpoints({
  endpoints: (builder) => ({
    /** The organisation, its sub-organisations and its counts: { organization, statistics } */
    getOrganization: builder.query({
      query: () => 'organization/get-organization',
      providesTags: [ORGANIZATION]
    }),
    /** The subscription and its usage, as the route answers: { subscription, usage, … } */
    getSubscription: builder.query({
      query: () => 'subscriptions',
      providesTags: [BILLING]
    }),
    getPlans: builder.query({
      query: () => 'subscriptions/plans',
      transformResponse: (answer) => answer?.plans ?? [],
      providesTags: ['Plans']
    }),
    getPaymentMethod: builder.query({
      query: () => 'subscriptions/payment-method',
      transformResponse: (answer) => answer?.paymentMethod ?? null,
      providesTags: [BILLING]
    }),
    getInvoices: builder.query({
      query: () => 'subscriptions/invoices',
      transformResponse: (answer) => answer?.invoices ?? [],
      providesTags: [BILLING]
    }),

    // The saved organisation shows at once, as before, until the page's new answer is there
    /** The signed-in person, as store/reducers/user reads it: only for personRefreshed, nothing keeps it */
    getSignedInPerson: builder.query({
      query: () => 'user',
      keepUnusedDataFor: 0
    }),

    updateOrganization: change(builder, 'organization/update-organization', [ORGANIZATION], async (arg, api) => {
      showSaved(api, (answer) => answer.organization && { organization: answer.organization });
      await personAskedAgain(arg, api);
    }),
    uploadLogo: change(builder, 'organization/upload-logo', [ORGANIZATION], (_, api) =>
      showSaved(api, (answer, shown) => answer.logoUrl && { organization: { ...shown.organization, logo_url: answer.logoUrl } })),

    syncSubscription: change(builder, 'subscriptions/sync', [BILLING, SUB_ORGANIZATIONS], personAskedAgain),
    cancelSubscription: change(builder, 'subscriptions/cancel', [BILLING], personAskedAgain),
    reactivateSubscription: change(builder, 'subscriptions/reactivate', [BILLING], personAskedAgain),
    changePlan: change(builder, 'subscriptions/change-plan', [BILLING, SUB_ORGANIZATIONS], personAskedAgain),
    // Both answer with a Stripe page to go to; what Stripe changes there comes back through "sync"
    startCheckout: change(builder, 'subscriptions/checkout', []),
    openBillingPortal: change(builder, 'subscriptions/billing-portal', [])
  })
});

export const {
  useGetOrganizationQuery,
  useGetSubscriptionQuery,
  useGetPlansQuery,
  useGetPaymentMethodQuery,
  useGetInvoicesQuery,
  useUpdateOrganizationMutation,
  useUploadLogoMutation,
  useSyncSubscriptionMutation,
  useCancelSubscriptionMutation,
  useReactivateSubscriptionMutation,
  useChangePlanMutation,
  useStartCheckoutMutation,
  useOpenBillingPortalMutation
} = organizationApi;

/**
 * Why a request was refused, for the screen (lib/api/errorShape.js: a screen shows `message || error`).
 * An unexpected failure on the server (INTERNAL_ERROR), or no answer at all, shows the screen's general text;
 * a refusal the route meant to say in words (a 400 to 499, or Stripe out of reach) shows its own sentence.
 */
export const refusalOf = (error, general) => {
  if (typeof error?.status !== 'number' || error.data?.code === 'INTERNAL_ERROR') return general;
  return error.data?.message || error.data?.error || general;
};

/**
 * What the billing card can offer, from the subscription answer. Only an answer that says there is none
 * offers the plans to subscribe to: while the subscription is unknown, because it is still asked for or
 * because the answer failed (refused or not reached), no plan is offered, so a click can never start a
 * checkout for an organisation that has a subscription.
 */
export const subscriptionShown = (answer) => {
  if (answer.isFetching || answer.isUninitialized) return { state: 'asking' };
  if (answer.isError) return { state: 'unknown', refusal: refusalOf(answer.error, 'Failed to load subscription') };
  const subscription = answer.currentData?.subscription ?? null;
  return subscription ? { state: 'subscribed', subscription } : { state: 'none' };
};

/**
 * Whether the screen still waits for the answers it asked for when it opened, as before: a saved answer
 * from an earlier visit is not shown as this visit's (the screens asked again each time they opened).
 */
export const useWaitingSinceOpen = (...answers) => {
  const [openedAt] = useState(() => Date.now());
  return !answers.every(({ fulfilledTimeStamp = 0, isError, isFetching }) => fulfilledTimeStamp >= openedAt || (isError && !isFetching));
};
