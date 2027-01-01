import { projectApi } from './projectApi';

/** When sign-ins end by themselves in the organisation: { choice, choices }, with the same rules as the other answers */
const signInTimesApi = projectApi.enhanceEndpoints({ addTagTypes: ['SignInTimes'] }).injectEndpoints({
  endpoints: (builder) => ({
    getSignInTimes: builder.query({
      query: () => 'organization/sign-in-times',
      providesTags: ['SignInTimes']
    }),
    chooseSignInTimes: builder.mutation({
      query: (choice) => ({ url: 'organization/sign-in-times', method: 'POST', body: { choice } }),
      invalidatesTags: ['SignInTimes']
    })
  })
});

export const { useGetSignInTimesQuery, useChooseSignInTimesMutation } = signInTimesApi;
