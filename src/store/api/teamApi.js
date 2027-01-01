import { projectApi } from './projectApi';

// ==============================|| MY TEAM: THE ORGANISATION'S INSTRUCTORS ||============================== //
//
// The same rules as the project answers (projectApi.js): the page asks again each time it opens, and a saved
// change names what it changed. An instructor's name, type or status also shows on every project they teach
// in (the agenda's sessions): a saved change asks those again where they are open, instead of after a minute.

const INSTRUCTORS = 'TeamInstructors';

// Only a saved change asks anything again; after a refusal the page keeps what it shows, as before
const whenSaved = (tags) => (result, error) => (error ? [] : tags);
const INSTRUCTOR_CHANGED = [INSTRUCTORS, 'ProjectAgenda'];

export const teamApi = projectApi.enhanceEndpoints({ addTagTypes: [INSTRUCTORS] }).injectEndpoints({
  endpoints: (builder) => ({
    /** The organisation's instructors, with how many projects and courses each has */
    getTeamInstructors: builder.query({
      query: () => 'instructors/fetchInstructors',
      providesTags: [INSTRUCTORS]
    }),
    createInstructor: builder.mutation({
      query: (body) => ({ url: 'instructors/createInstructor', method: 'POST', body }),
      invalidatesTags: whenSaved([INSTRUCTORS])
    }),
    /** Details, or only the status (switched off) */
    updateInstructor: builder.mutation({
      query: (body) => ({ url: 'instructors/updateInstructor', method: 'PUT', body }),
      invalidatesTags: whenSaved(INSTRUCTOR_CHANGED)
    }),
    deleteInstructor: builder.mutation({
      query: (id) => ({ url: 'instructors/deleteInstructor', method: 'DELETE', params: { id } }),
      invalidatesTags: whenSaved(INSTRUCTOR_CHANGED)
    })
  })
});

export const {
  useGetTeamInstructorsQuery,
  useCreateInstructorMutation,
  useUpdateInstructorMutation,
  useDeleteInstructorMutation
} = teamApi;
