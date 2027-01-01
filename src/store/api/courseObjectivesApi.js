import { useEffect } from 'react';
import { useDispatch } from 'react-redux';
import { courseApi, errorMessage } from './courseApi';
import { openSnackbar } from '../reducers/snackbar';

// ==============================|| A COURSE'S AND A MODULE'S OBJECTIVES ||============================== //
//
// The same rules as the course list (courseApi.js). A course's objectives carry the course's ID, a module's
// objectives the module's. A change names those objectives: no other answer of the cache shows them.

const courseObjectivesOf = (courseId) => ({ type: 'CourseObjectives', id: Number(courseId) });
const moduleObjectivesOf = (moduleId) => ({ type: 'ModuleObjectives', id: Number(moduleId) });

const change = (builder, url, method, named) => builder.mutation({
  query: ({ body, path = '' }) => ({ url: `courses/${url}${path}`, method, body }),
  invalidatesTags: (_, __, { of }) => [of ? named(of) : named.everyone]
});
courseObjectivesOf.everyone = 'CourseObjectives';
moduleObjectivesOf.everyone = 'ModuleObjectives';

export const courseObjectivesApi = courseApi.enhanceEndpoints({ addTagTypes: ['CourseObjectives', 'ModuleObjectives'] }).injectEndpoints({
  endpoints: (builder) => ({
    getCourseObjectives: builder.query({
      query: (courseId) => `courses/course-objectives?courseId=${courseId}`,
      transformResponse: (answer) => answer?.objectives ?? [],
      providesTags: (_, __, courseId) => [courseObjectivesOf(courseId)]
    }),
    addCourseObjective: change(builder, 'course-objectives', 'POST', courseObjectivesOf),
    updateCourseObjective: change(builder, 'course-objectives', 'PUT', courseObjectivesOf),
    deleteCourseObjective: change(builder, 'course-objectives', 'DELETE', courseObjectivesOf),

    getModuleObjectives: builder.query({
      query: (moduleId) => `courses/module-objectives?moduleId=${moduleId}`,
      transformResponse: (answer) => answer?.objectives ?? [],
      providesTags: (_, __, moduleId) => [moduleObjectivesOf(moduleId)]
    }),
    addModuleObjective: change(builder, 'module-objectives', 'POST', moduleObjectivesOf),
    updateModuleObjective: change(builder, 'module-objectives', 'PUT', moduleObjectivesOf),
    deleteModuleObjective: change(builder, 'module-objectives', 'DELETE', moduleObjectivesOf)
  })
});

const NO_OBJECTIVES = [];
const saved = (message) => openSnackbar({ open: true, message, variant: 'alert', alert: { color: 'success', variant: 'filled' } });
const refused = (message) => openSnackbar({ open: true, message, variant: 'alert', alert: { color: 'error', variant: 'filled' } });

/** Says why a read was refused, once for each refusal, as the old store did */
const useRefusalShown = (error, fallback) => {
  const dispatch = useDispatch();
  useEffect(() => { if (error) dispatch(refused(errorMessage(error, fallback))); }, [error, fallback, dispatch]);
};

// `currentData`, not `data`: when another course or module is chosen, `data` is still the one before it
// until the new answer is there, and stays it when that answer fails. An edit or a delete there would go
// out with the wrong one. The objectives shown are always those of the course or module chosen, or none.

/** A course's objectives, asked for each time the syllabus opens or shows another course, as before */
export const useCourseObjectives = (courseId) => {
  const { currentData = NO_OBJECTIVES, error } = courseObjectivesApi.useGetCourseObjectivesQuery(Number(courseId), { skip: !courseId, refetchOnMountOrArgChange: true });
  useRefusalShown(error, 'Failed to fetch course objectives');
  return currentData;
};

/** A module's objectives, asked for the first time the module is chosen, as before */
export const useModuleObjectives = (moduleId) => {
  const { currentData = NO_OBJECTIVES, error } = courseObjectivesApi.useGetModuleObjectivesQuery(Number(moduleId), { skip: !moduleId });
  useRefusalShown(error, 'Failed to fetch module objectives');
  return currentData;
};

// ==============================|| FOR THE SCREENS ||============================== //
//
// The screens call these as they called the old store's actions: the same requests and messages.

/** The course or module whose objectives, on the screen now, hold this objective */
const holding = (state, endpoint, objectiveId) => Object.values(state.projectApi.queries)
  .find(({ endpointName, data }) => endpointName === endpoint && data?.some(({ id }) => id === objectiveId))?.originalArgs;

const send = (endpoint, of, body, path) => (dispatch) =>
  dispatch(courseObjectivesApi.endpoints[endpoint].initiate({ of: of && Number(of), body, path })).unwrap();
const show = (endpoint, of, recipe) => courseObjectivesApi.util.updateQueryData(endpoint, Number(of), recipe);
const replace = (saved) => (objectives) => {
  const index = objectives.findIndex(({ id }) => id === saved.id);
  if (index !== -1) objectives[index] = saved;
};

/** Answers true when saved; false keeps the field open, so nothing typed is lost. As do the other three that add or change one */
export const addCourseObjective = (courseId, objective, createdBy) => async (dispatch) => {
  try {
    const answer = await dispatch(send('addCourseObjective', courseId, { courseId, objective, createdBy }));
    dispatch(show('getCourseObjectives', courseId, (objectives) => { objectives.push(answer.objective); }));
    dispatch(saved('Course objective added successfully'));
    return true;
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to add course objective')));
    return false;
  }
};

export const updateCourseObjective = (id, objective, updatedBy) => async (dispatch, getState) => {
  const courseId = holding(getState(), 'getCourseObjectives', id);
  try {
    const answer = await dispatch(send('updateCourseObjective', courseId, { id, objective, updatedBy }));
    dispatch(show('getCourseObjectives', courseId, replace(answer.objective)));
    dispatch(saved('Course objective updated successfully'));
    return true;
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to update course objective')));
    return false;
  }
};

export const deleteCourseObjective = (id) => async (dispatch, getState) => {
  const courseId = holding(getState(), 'getCourseObjectives', id);
  try {
    await dispatch(send('deleteCourseObjective', courseId, undefined, `?id=${id}`));
    dispatch(show('getCourseObjectives', courseId, (objectives) => objectives.filter((one) => one.id !== id)));
    dispatch(saved('Course objective deleted successfully'));
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to delete course objective')));
  }
};

export const addModuleObjective = (moduleId, objective, createdBy) => async (dispatch) => {
  try {
    const answer = await dispatch(send('addModuleObjective', moduleId, { moduleId, objective, createdBy }));
    dispatch(show('getModuleObjectives', moduleId, (objectives) => { objectives.push(answer.objective); }));
    dispatch(saved('Module objective added successfully'));
    return true;
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to add module objective')));
    return false;
  }
};

export const updateModuleObjective = (moduleId, id, objective, updatedBy) => async (dispatch) => {
  try {
    const answer = await dispatch(send('updateModuleObjective', moduleId, { id, objective, updatedBy }));
    dispatch(show('getModuleObjectives', moduleId, replace(answer.objective)));
    dispatch(saved('Module objective updated successfully'));
    return true;
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to update module objective')));
    return false;
  }
};

export const deleteModuleObjective = (moduleId, id) => async (dispatch) => {
  try {
    await dispatch(send('deleteModuleObjective', moduleId, undefined, `?id=${id}`));
    dispatch(show('getModuleObjectives', moduleId, (objectives) => objectives.filter((one) => one.id !== id)));
    dispatch(saved('Module objective deleted successfully'));
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to delete module objective')));
  }
};
