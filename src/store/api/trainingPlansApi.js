import { projectApi } from './projectApi';
import { errorMessage } from './courseApi';
import { openSnackbar } from '../reducers/snackbar';

// ==============================|| A CURRICULUM'S TRAINING PLANS ||============================== //
//
// The same rules as the project answers (projectApi.js). A curriculum's training plans carry the
// curriculum's ID. A change names those plans, and the answers of every project: a project shows the
// plans of its curriculums, and a plan doesn't know its projects. Only what is on the screen is asked again.

const plansOf = (curriculumId) => ({ type: 'TrainingPlans', id: Number(curriculumId) });
const planChanged = (curriculumId) => [curriculumId ? plansOf(curriculumId) : 'TrainingPlans', 'Project'];

export const trainingPlansApi = projectApi.enhanceEndpoints({ addTagTypes: ['TrainingPlans'] }).injectEndpoints({
  endpoints: (builder) => ({
    /** A curriculum's training plans, each with its days */
    getCurriculumTrainingPlans: builder.query({
      query: (curriculumId) => `training-plans/fetch?curriculumId=${curriculumId}`,
      providesTags: (_, __, curriculumId) => [plansOf(curriculumId)]
    }),
    createTrainingPlan: builder.mutation({
      query: (plan) => ({ url: 'training-plans/create', method: 'POST', body: plan }),
      invalidatesTags: (_, __, plan) => planChanged(plan?.curriculumId)
    }),
    updateTrainingPlan: builder.mutation({
      query: (plan) => ({ url: 'training-plans/update', method: 'PUT', body: plan }),
      invalidatesTags: (_, __, plan) => planChanged(plan?.curriculumId)
    })
  })
});

// ==============================|| FOR THE SCREENS ||============================== //
//
// The curriculum page asks for its plan once when it opens and edits a copy of it; these answer as the
// old store's actions and its own request did: the same requests, messages, answers and errors.

/** The curriculum's training plans as the route answers ({ success, data }), asked for now */
export const askTrainingPlans = (curriculumId) => async (dispatch) => {
  const question = dispatch(trainingPlansApi.endpoints.getCurriculumTrainingPlans.initiate(Number(curriculumId), { forceRefetch: true }));
  try {
    return await question.unwrap();
  } finally {
    // The page edits its own copy: the cache need not keep this answer for it
    question.unsubscribe();
  }
};

const save = (endpoint, done, failed) => (plan) => async (dispatch) => {
  try {
    const answer = await dispatch(trainingPlansApi.endpoints[endpoint].initiate(plan)).unwrap();
    dispatch(openSnackbar({ open: true, message: done, variant: 'alert', alert: { color: 'success', variant: 'filled' } }));
    return answer.data;
  } catch (error) {
    dispatch(openSnackbar({ open: true, message: errorMessage(error, failed), variant: 'alert', alert: { color: 'error', variant: 'filled' } }));
    throw error;
  }
};

/** Answers the saved plan; throws when it isn't saved, after saying why */
export const createTrainingPlan = save('createTrainingPlan', 'Training plan created successfully', 'Failed to create training plan');

/** Answers the saved plan; throws when it isn't saved, after saying why */
export const updateTrainingPlan = save('updateTrainingPlan', 'Training plan updated successfully', 'Failed to update training plan');
