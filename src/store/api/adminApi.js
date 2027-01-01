import { projectApi } from './projectApi';
import { personRefreshed } from './organizationApi';

// ==============================|| THE ORGANISATION'S ADMIN: ITS USERS AND ROLES ||============================== //
//
// The admin pages (pages/admin/users.js, pages/admin/roles.js and their dialogs). The same rules as the project
// answers (projectApi.js): each page asks again each time it opens, and a change names what it changed, so what
// shows after it is what the server answers.
//
// A change to a role or to somebody's permissions can change the signed-in person's own permissions: the person
// is asked for again quietly after it, so the menus and buttons follow without a reload. The server decides what
// somebody may do, as before: nothing here is a permission.

const USERS = 'AdminUsers';
const ROLES = 'AdminRoles';
const USER_PERMISSIONS = 'AdminUserPermissions';
const SUB_ORGANIZATIONS = 'SubOrganizations';
// The organisation and its plan's usage, as organizationApi.js names them
const SUB_ORGANIZATION_CHANGED = [SUB_ORGANIZATIONS, 'Organization', 'Billing'];

// Only a saved change asks anything again; after a refusal the page keeps what it shows, as before
const whenSaved = (tags) => (result, error, arg) => (error ? [] : tags(arg));

/** After a saved change to a role or to permissions: the signed-in person again, quietly */
const personAskedAgain = async (_, { dispatch, queryFulfilled }) => {
  try {
    await queryFulfilled;
  } catch {
    return; // Not saved: nothing changed
  }
  dispatch(personRefreshed());
};

export const adminApi = projectApi.enhanceEndpoints({ addTagTypes: [USERS, ROLES, USER_PERMISSIONS, SUB_ORGANIZATIONS] }).injectEndpoints({
  endpoints: (builder) => ({
    /** A page of the organisation's users: { users, pagination } */
    getAdminUsers: builder.query({
      // What is undefined is left out of the question; the search is sent even empty, as before
      query: (params) => ({ url: 'admin/users', params }),
      providesTags: [USERS]
    }),
    /** The roles, with their permission counts */
    getAdminRoles: builder.query({
      query: () => 'admin/roles',
      transformResponse: (answer) => answer?.roles ?? [],
      providesTags: [{ type: ROLES, id: 'LIST' }]
    }),
    /** The organisation's sub-organisations and the plan's limit on them: { subOrganizations, limits } */
    getSubOrganizations: builder.query({
      query: () => 'organization/sub-organizations',
      providesTags: [SUB_ORGANIZATIONS]
    }),
    /** One user's permissions: from their role, and their own overrides */
    getUserPermissions: builder.query({
      query: (userId) => `admin/users/${userId}/permissions`,
      providesTags: (_, __, userId) => [{ type: USER_PERMISSIONS, id: userId }]
    }),
    /** One role's permissions in this organisation */
    getAdminRolePermissions: builder.query({
      query: (roleId) => `admin/roles/${roleId}/permissions`,
      providesTags: (_, __, roleId) => [{ type: ROLES, id: roleId }]
    }),

    saveUserPermissions: builder.mutation({
      query: ({ userId, ...body }) => ({ url: `admin/users/${userId}/permissions`, method: 'PUT', body }),
      invalidatesTags: whenSaved(({ userId }) => [{ type: USER_PERMISSIONS, id: userId }]),
      onQueryStarted: personAskedAgain
    }),
    saveRolePermissions: builder.mutation({
      query: ({ roleId, ...body }) => ({ url: `admin/roles/${roleId}/permissions`, method: 'PUT', body }),
      // Everybody with the role has what it gives: every user's permissions are asked again where shown
      invalidatesTags: whenSaved(({ roleId }) => [{ type: ROLES, id: roleId }, { type: ROLES, id: 'LIST' }, USER_PERMISSIONS]),
      onQueryStarted: personAskedAgain
    }),
    /** Name, sub-organisation, active */
    updateUser: builder.mutation({
      query: ({ userId, ...body }) => ({ url: `admin/users/${userId}`, method: 'PUT', body }),
      invalidatesTags: whenSaved(() => [USERS]),
      onQueryStarted: personAskedAgain
    }),
    changeUserRole: builder.mutation({
      query: ({ userId, role }) => ({ url: `admin/users/${userId}/role`, method: 'PUT', body: { role } }),
      invalidatesTags: whenSaved(({ userId }) => [USERS, { type: USER_PERMISSIONS, id: userId }]),
      onQueryStarted: personAskedAgain
    }),
    changeUserAppRole: builder.mutation({
      query: ({ userId, roleId }) => ({ url: `admin/users/${userId}/app-role`, method: 'PUT', body: { roleId } }),
      invalidatesTags: whenSaved(({ userId }) => [USERS, { type: USER_PERMISSIONS, id: userId }]),
      onQueryStarted: personAskedAgain
    }),
    // A sub-organisation shows in the list, in the organisation's card, in the plan's usage and, by its name,
    // in the header: all of them are asked again after a saved change
    createSubOrganization: builder.mutation({
      query: (body) => ({ url: 'organization/sub-organizations/create', method: 'POST', body }),
      invalidatesTags: whenSaved(() => SUB_ORGANIZATION_CHANGED),
      onQueryStarted: personAskedAgain
    }),
    updateSubOrganization: builder.mutation({
      query: ({ id, ...body }) => ({ url: `organization/sub-organizations/${id}`, method: 'PUT', body }),
      invalidatesTags: whenSaved(() => SUB_ORGANIZATION_CHANGED),
      onQueryStarted: personAskedAgain
    }),
    deleteSubOrganization: builder.mutation({
      query: (id) => ({ url: `organization/sub-organizations/${id}`, method: 'DELETE' }),
      invalidatesTags: whenSaved(() => SUB_ORGANIZATION_CHANGED),
      onQueryStarted: personAskedAgain
    }),
    inviteUser: builder.mutation({
      query: (body) => ({ url: 'admin/users/invite', method: 'POST', body }),
      invalidatesTags: whenSaved(() => [USERS])
    })
  })
});

export const {
  useGetAdminUsersQuery,
  useGetAdminRolesQuery,
  useGetSubOrganizationsQuery,
  useGetUserPermissionsQuery,
  useGetAdminRolePermissionsQuery,
  useSaveUserPermissionsMutation,
  useSaveRolePermissionsMutation,
  useUpdateUserMutation,
  useChangeUserRoleMutation,
  useChangeUserAppRoleMutation,
  useInviteUserMutation,
  useCreateSubOrganizationMutation,
  useUpdateSubOrganizationMutation,
  useDeleteSubOrganizationMutation
} = adminApi;

/** Each page asks again each time it opens, and again when what it shows changes, as before */
export const EACH_TIME = { refetchOnMountOrArgChange: true };
