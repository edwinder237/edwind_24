import { projectApi } from './projectApi';

// ==============================|| THE HEADER: SWITCHING ORGANISATION, AND FEEDBACK ||============================== //
//
// The header's sub-organisation switcher, the profile menu's organisation switch, and the same switch on the
// subscription-inactive page. The lists are asked each time they are opened, as before. A switch is followed by a
// full page load, as before, so it names nothing: nothing of the previous organisation stays on the page.
// A list shows only the newest answer: nothing of an earlier one while a new one is asked for, and nothing after a
// refresh that failed (the server refuses a switch it doesn't allow anyway). A list nobody shows is not kept.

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

// What a successful answer lists, or nothing: an answer still on its way, or a failed one, lists nothing
const listedBy = (answer) => (!answer.isError && answer.currentData?.success ? answer.currentData : null);

/** The header's sub-organisation list: asked once the person is known, and again with refetch */
export function useSwitchableSubOrganizations({ skip }) {
  const answer = useGetSwitchableSubOrganizationsQuery(undefined, { skip });
  const listed = listedBy(answer);
  return {
    subOrganizations: listed?.subOrganizations || [],
    currentSubOrgId: listed?.currentSubOrganizationId ?? null,
    loading: answer.isFetching,
    initialLoaded: !answer.isUninitialized,
    listError: !answer.isFetching && (answer.isError || (answer.currentData && !answer.currentData.success)) ? 'Failed to load sub-organizations' : null,
    refetch: answer.refetch
  };
}

/** The organisations in the profile menu's dialog: asked each time it opens; a failed answer lists none, as before */
export function useParentOrganizations({ open }) {
  const answer = useGetParentOrganizationsQuery(undefined, { skip: !open, refetchOnMountOrArgChange: true });
  return { organizations: (open && listedBy(answer)?.organizations) || [], loading: answer.isFetching };
}
