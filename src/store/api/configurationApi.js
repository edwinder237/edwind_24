import { projectApi } from './projectApi';

// ==============================|| CONFIGURATION: ROLES, ROOMS, TOOLS AND TOPICS ||============================== //
//
// The four tabs of the configuration page (sections/apps/project-manager/resources). The same rules as the project
// answers (projectApi.js): each tab asks again each time it opens, and a saved change names what it changed.
// What is set here also shows on the projects: a saved change asks those answers again where they are open, at once
// instead of after a minute. A project answer is named by its type alone, so every project's answer is asked again.

const ROLES = 'ParticipantRoles';
const ROOMS = 'Rooms';
const TOOLS = 'OrganizationTools';
const TOPICS = 'Topics';

// Only a saved change asks anything again; after a refusal the tab keeps what it shows, as before
const whenSaved = (tags) => (result, error) => (error ? [] : tags);

// What shows each list on a project: the participants' roles, the sessions' rooms, the project's topics, the tools
const ROLE_CHANGED = [ROLES, 'Participant', 'ProjectParticipants'];
const ROOM_CHANGED = [ROOMS, 'ProjectAgenda', 'ProjectSettings'];
const TOPIC_CHANGED = [TOPICS, 'ProjectSettings'];
const TOOL_CHANGED = [TOOLS, 'ProjectParticipants'];

export const configurationApi = projectApi.enhanceEndpoints({ addTagTypes: [ROLES, ROOMS, TOOLS, TOPICS] }).injectEndpoints({
  endpoints: (builder) => ({
    /** The organisation's participant roles, with their details */
    getParticipantRoles: builder.query({
      query: () => 'participant-roles',
      providesTags: [ROLES]
    }),
    /** { title, description }: the new role */
    createParticipantRole: builder.mutation({
      query: (body) => ({ url: 'participant-roles', method: 'POST', body }),
      invalidatesTags: whenSaved(ROLE_CHANGED)
    }),
    /** { id, body: { title, description } } */
    updateParticipantRole: builder.mutation({
      query: ({ id, body }) => ({ url: `participant-roles/${id}`, method: 'PUT', body }),
      invalidatesTags: whenSaved(ROLE_CHANGED)
    }),
    deleteParticipantRole: builder.mutation({
      query: (id) => ({ url: `participant-roles/${id}`, method: 'DELETE' }),
      invalidatesTags: whenSaved(ROLE_CHANGED)
    }),

    /** The organisation's rooms, each with its training recipient */
    getRooms: builder.query({
      query: () => 'rooms',
      providesTags: [ROOMS]
    }),
    /** The training recipients a new room can belong to. Nothing here changes them */
    getRoomTrainingRecipients: builder.query({
      query: () => 'training-recipients/fetchAll'
    }),
    createRoom: builder.mutation({
      query: (body) => ({ url: 'rooms', method: 'POST', body }),
      invalidatesTags: whenSaved(ROOM_CHANGED)
    }),
    /** { id, body }: the whole room as the tab sends it, from the edit window or with only its note changed */
    updateRoom: builder.mutation({
      query: ({ id, body }) => ({ url: `rooms/${id}`, method: 'PUT', body }),
      invalidatesTags: whenSaved(ROOM_CHANGED)
    }),
    deleteRoom: builder.mutation({
      query: (id) => ({ url: `rooms/${id}`, method: 'DELETE' }),
      invalidatesTags: whenSaved(ROOM_CHANGED)
    }),

    /** The organisation's tool templates */
    getOrganizationTools: builder.query({
      query: () => 'organization-tools',
      providesTags: [TOOLS]
    }),
    createOrganizationTool: builder.mutation({
      query: (body) => ({ url: 'organization-tools', method: 'POST', body }),
      invalidatesTags: whenSaved(TOOL_CHANGED)
    }),
    /** { id, body: { name, toolType, toolUrl, toolDescription } } */
    updateOrganizationTool: builder.mutation({
      query: ({ id, body }) => ({ url: `organization-tools/${id}`, method: 'PUT', body }),
      invalidatesTags: whenSaved(TOOL_CHANGED)
    }),
    deleteOrganizationTool: builder.mutation({
      query: (id) => ({ url: `organization-tools/${id}`, method: 'DELETE' }),
      invalidatesTags: whenSaved(TOOL_CHANGED)
    }),

    /** The organisation's topics, with how often each is used */
    getTopics: builder.query({
      query: () => 'topics',
      providesTags: [TOPICS]
    }),
    /** { title, description, color, icon }: the new topic */
    createTopic: builder.mutation({
      query: (body) => ({ url: 'topics', method: 'POST', body }),
      invalidatesTags: whenSaved(TOPIC_CHANGED)
    }),
    /** { id, body: { title, description, color, icon } } */
    updateTopic: builder.mutation({
      query: ({ id, body }) => ({ url: `topics/${id}`, method: 'PUT', body }),
      invalidatesTags: whenSaved(TOPIC_CHANGED)
    }),
    deleteTopic: builder.mutation({
      query: (id) => ({ url: `topics/${id}`, method: 'DELETE' }),
      invalidatesTags: whenSaved(TOPIC_CHANGED)
    })
  })
});

export const {
  useGetParticipantRolesQuery,
  useCreateParticipantRoleMutation,
  useUpdateParticipantRoleMutation,
  useDeleteParticipantRoleMutation,
  useGetRoomsQuery,
  useGetRoomTrainingRecipientsQuery,
  useCreateRoomMutation,
  useUpdateRoomMutation,
  useDeleteRoomMutation,
  useGetOrganizationToolsQuery,
  useCreateOrganizationToolMutation,
  useUpdateOrganizationToolMutation,
  useDeleteOrganizationToolMutation,
  useGetTopicsQuery,
  useCreateTopicMutation,
  useUpdateTopicMutation,
  useDeleteTopicMutation
} = configurationApi;
