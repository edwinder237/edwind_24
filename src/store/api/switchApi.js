import { projectApi } from './projectApi';

// ==============================|| THE HEADER: SWITCHING ORGANISATION, AND FEEDBACK ||============================== //
//
// The header's sub-organisation switcher, the profile menu's organisation switch, and the same switch on the
// subscription-inactive page. The lists are asked each time they are opened, as before. A switch is followed by a
// full page load, as before, so it names nothing: nothing of the previous organisation stays on the page.

export const switchApi = projectApi.injectEndpoints({
  endpoints: (builder) => ({
    /** The sub-organisations one can switch to: { success, subOrganizations, currentSubOrganizationId } */
    getSwitchableSubOrganizations: builder.query({
      query: () => 'organization/list-organizations',
      keepUnusedDataFor: 0
    }),
    /** The organisations the person belongs to: { success, organizations } */
    getParentOrganizations: builder.query({
      query: () => 'organization/list-parent-organizations',
      keepUnusedDataFor: 0
    }),
    switchSubOrganization: builder.mutation({
      query: (subOrganizationId) => ({ url: 'organization/switch-organization', method: 'POST', body: { subOrganizationId } })
    }),
    switchParentOrganization: builder.mutation({
      query: (organizationId) => ({ url: 'organization/switch-parent-organization', method: 'POST', body: { organizationId } })
    }),
    /** A message from the profile menu's "Feedback & Support" */
    sendFeedback: builder.mutation({
      query: (body) => ({ url: 'feedback', method: 'POST', body })
    })
  })
});

export const {
  useGetSwitchableSubOrganizationsQuery,
  useGetParentOrganizationsQuery,
  useSwitchSubOrganizationMutation,
  useSwitchParentOrganizationMutation,
  useSendFeedbackMutation
} = switchApi;
