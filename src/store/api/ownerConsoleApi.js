import { projectApi } from './projectApi';

// ==============================|| THE OWNER CONSOLE ||============================== //
//
// The platform owner's pages (pages/internal/*): every organisation, its people and plan, the plans' limits,
// the default role permissions, the subscriptions and the providers' usage. The same rules as the project
// answers (projectApi.js). Each page asks again each time it opens, as before; a change names the answer it
// changed, so what shows after it is what the server answers. The server decides who may see and change
// any of it (scope 'admin' and the owner check), as before: nothing here is a permission.

const ORGANIZATIONS = 'OwnerOrganizations';
const ORGANIZATION = 'OwnerOrganization';
const SUBSCRIPTIONS = 'OwnerSubscriptions';
const LIMITS = 'PlanLimits';
const ROLES = 'DefaultRolePermissions';

const asked = (url, params) => {
  const query = new URLSearchParams(Object.entries(params ?? {}).filter(([, value]) => value !== undefined && value !== '' && value !== null)).toString();
  return query ? `${url}?${query}` : url;
};

/** The providers whose usage the usage page shows, each from its own route */
const USAGE_SERVICES = ['neon', 'resend', 'maps', 'workos', 'stripe', 'r2', 'gemini'];

// A change to one organisation is asked again on its own page. The lists ask again each time they open, and
// the organisations list asks again itself after its own changes, counting its roles and billing again.
const organizationChanged = (id) => [{ type: ORGANIZATION, id }];

export const ownerConsoleApi = projectApi.enhanceEndpoints({ addTagTypes: [ORGANIZATIONS, ORGANIZATION, SUBSCRIPTIONS, LIMITS, ROLES] }).injectEndpoints({
  endpoints: (builder) => ({
    /** A page of organisations: { organizations, pagination, stats, roles?, billing? } */
    getOwnerOrganizations: builder.query({
      query: (params) => asked('internal/organizations', params),
      providesTags: [ORGANIZATIONS]
    }),
    /** One organisation with its people and its subscription */
    getOwnerOrganization: builder.query({
      query: (id) => `internal/organizations/${id}`,
      providesTags: (_, __, id) => [{ type: ORGANIZATION, id }]
    }),
    /** How many people go and how many stay when it is switched off or deleted */
    getPeopleCount: builder.query({
      query: (id) => `internal/organizations/${id}/people`,
      keepUnusedDataFor: 0
    }),
    setOrganizationStatus: builder.mutation({
      query: ({ id, ...body }) => ({ url: `internal/organizations/${id}/status`, method: 'PUT', body }),
      // The list shows each one's status
      invalidatesTags: (_, __, { id }) => [...organizationChanged(id), ORGANIZATIONS]
    }),
    deleteOrganization: builder.mutation({
      query: ({ id, confirmTitle }) => ({ url: `internal/organizations/${id}`, method: 'DELETE', body: { confirmTitle } }),
      // A deletion that stopped has switched it off: asked again either way, with the list
      invalidatesTags: (_, __, { id }) => [...organizationChanged(id), ORGANIZATIONS]
    }),
    updateMember: builder.mutation({
      query: ({ id, memberId, ...body }) => ({ url: `internal/organizations/${id}/users/${memberId}`, method: 'PUT', body }),
      invalidatesTags: (_, __, { id }) => organizationChanged(id)
    }),
    removeMember: builder.mutation({
      query: ({ id, memberId, keepsAccount }) => ({
        url: asked(`internal/organizations/${id}/users/${memberId}`, { keepsAccount: keepsAccount ? 'true' : undefined }),
        method: 'DELETE'
      }),
      invalidatesTags: (_, __, { id }) => organizationChanged(id)
    }),
    reactivateOrganizationSubscription: builder.mutation({
      query: (id) => ({ url: `internal/organizations/${id}/reactivate-subscription`, method: 'PUT' }),
      invalidatesTags: (_, __, id) => organizationChanged(id)
    }),
    changeOrganizationPlan: builder.mutation({
      query: ({ id, planId }) => ({ url: `internal/organizations/${id}/change-plan`, method: 'PUT', body: { planId } }),
      invalidatesTags: (_, __, { id }) => organizationChanged(id)
    }),
    /** Every subscription, a page at a time: { subscriptions, pagination, stats } */
    getOwnerSubscriptions: builder.query({
      query: (params) => asked('internal/subscriptions', params),
      providesTags: [SUBSCRIPTIONS]
    }),

    /** The plans with their limits and features, and the organisations on each: { plans, organizations } */
    getPlanLimits: builder.query({
      query: () => 'internal/subscription-limits',
      providesTags: [LIMITS]
    }),
    savePlanLimits: builder.mutation({
      query: (body) => ({ url: 'internal/subscription-limits', method: 'PUT', body }),
      invalidatesTags: [LIMITS]
    }),

    /** The roles with how many permissions each has by default */
    getDefaultRoles: builder.query({
      query: () => 'internal/role-permissions',
      transformResponse: (answer) => answer?.roles ?? [],
      providesTags: [{ type: ROLES, id: 'LIST' }]
    }),
    /** One role's default permissions, by category */
    getDefaultRolePermissions: builder.query({
      query: (roleId) => asked('internal/role-permissions', { roleId }),
      providesTags: (_, __, roleId) => [{ type: ROLES, id: roleId }]
    }),
    saveDefaultRolePermissions: builder.mutation({
      query: (body) => ({ url: 'internal/role-permissions', method: 'PUT', body }),
      invalidatesTags: (_, __, { roleId }) => [{ type: ROLES, id: 'LIST' }, { type: ROLES, id: roleId }]
    }),

    /**
     * One provider's usage, as its route answers. A refusal is shown the way it was before: its answer is
     * the card's (a provider that isn't set up answers so), and is not asked for again.
     */
    getServiceUsage: builder.query({
      query: (service) => {
        if (!USAGE_SERVICES.includes(service)) throw new Error(`No usage route for ${service}`);
        return { url: `internal/usage/${service}`, validateStatus: () => true };
      }
    }),
    /** The usage records counted for the chosen dates, provider and organisation */
    getUsageStats: builder.query({
      query: (params) => asked('internal/usage/stats', params)
    })
  })
});

export const {
  useGetOwnerOrganizationsQuery,
  useGetOwnerOrganizationQuery,
  useGetPeopleCountQuery,
  useSetOrganizationStatusMutation,
  useDeleteOrganizationMutation,
  useUpdateMemberMutation,
  useRemoveMemberMutation,
  useReactivateOrganizationSubscriptionMutation,
  useChangeOrganizationPlanMutation,
  useGetOwnerSubscriptionsQuery,
  useGetPlanLimitsQuery,
  useSavePlanLimitsMutation,
  useGetDefaultRolesQuery,
  useGetDefaultRolePermissionsQuery,
  useSaveDefaultRolePermissionsMutation,
  useGetServiceUsageQuery,
  useGetUsageStatsQuery
} = ownerConsoleApi;

/** Each page asks again each time it opens, and again when what it shows changes, as before */
export const EACH_TIME = { refetchOnMountOrArgChange: true };

/** One provider's usage for its card: [its answer or null, whether it is still asked for] */
export const useServiceUsage = (service, options) => {
  const answer = ownerConsoleApi.endpoints.getServiceUsage.useQuery(service, options);
  return [answer.data ?? null, answer.isFetching || answer.isUninitialized];
};
