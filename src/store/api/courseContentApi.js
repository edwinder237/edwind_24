import { useEffect, useState } from 'react';
import { courseApi, courseChanged, courseVersionChanged, errorMessage, SHOWN_IN_PROJECTS } from './courseApi';
import { refreshAnswers } from './projectApi';
import { openSnackbar } from '../reducers/snackbar';

// ==============================|| A COURSE'S MODULES AND ACTIVITIES ||============================== //
//
// The same rules as the course list (courseApi.js). A course's modules carry the course's ID. A change to
// a module or an activity names that course's modules, the course itself (its version and duration show
// in the list), and every project's course answers. When the change doesn't know its course, it names
// every course's modules: too wide rather than too narrow.

const modulesOf = (courseId) => ({ type: 'CourseModules', id: Number(courseId) });

/** What a change to a course's content refreshes */
const contentChanged = (courseId) => (courseId
  ? [modulesOf(courseId), ...courseChanged(courseId)]
  : ['CourseModules', { type: 'Course', id: 'LIST' }, ...SHOWN_IN_PROJECTS]);

/** A change sent as it was before; `courseId` only names what it refreshes, it is not sent */
const change = (builder, url, method = 'POST') => builder.mutation({
  query: ({ body, path = '' }) => ({ url: `courses/${url}${path}`, method, body }),
  invalidatesTags: (answer, _, { courseId }) => contentChanged(answer?.courseId ?? courseId)
});

export const courseContentApi = courseApi.enhanceEndpoints({ addTagTypes: ['CourseModules'] }).injectEndpoints({
  endpoints: (builder) => ({
    /** A course's modules, each with its activities */
    getCourseModules: builder.query({
      query: (courseId) => `courses/getModulesWithActivities?courseId=${courseId}`,
      transformResponse: (answer) => answer?.modules ?? [],
      providesTags: (_, __, courseId) => [modulesOf(courseId)]
    }),
    createModule: change(builder, 'db-create-module'),
    duplicateModule: change(builder, 'duplicate-module'),
    updateModuleLevel: change(builder, 'update-module-level', 'PUT'),
    updateModule: change(builder, 'db-update-module'),
    deleteModule: change(builder, 'db-delete-module'),
    updateModulesOrder: change(builder, 'update-module-order'),
    updateModuleContent: change(builder, 'db-update-module-content'),
    updateActivitiesOrder: change(builder, 'update-activity-order'),
    createActivity: change(builder, 'createActivity'),
    updateActivity: change(builder, 'updateActivity', 'PUT'),
    deleteActivity: change(builder, 'deleteActivity', 'DELETE')
  })
});

const NO_MODULES = [];

/**
 * A course's modules, asked again each time the course page opens, as before: loading until the first
 * answer since it opened is there (none is needed while the page doesn't know its course yet), and not again
 */
export const useCourseModulesOnOpen = (courseId) => {
  const [openedAt] = useState(() => Date.now());
  const [answered, setAnswered] = useState(false);
  const { data = NO_MODULES, fulfilledTimeStamp = 0, isError, isFetching } = courseContentApi.useGetCourseModulesQuery(
    Number(courseId), { skip: !courseId, refetchOnMountOrArgChange: true }
  );
  const done = !courseId || fulfilledTimeStamp >= openedAt || (isError && !isFetching);
  useEffect(() => { if (done) setAnswered(true); }, [done]);
  return { modules: data, loading: !(answered || done) };
};

/** A course's modules, for a part of the course page: the page has asked for them already */
export const useCourseModules = (courseId) =>
  courseContentApi.useGetCourseModulesQuery(Number(courseId), { skip: !courseId }).data ?? NO_MODULES;

// ==============================|| FOR THE SCREENS ||============================== //
//
// The screens call these as they called the old store's actions: the same requests, messages and answers.
// What a change shows is put on the screen at once, as before, until the course's new modules are there.

/** The course whose modules, on the screen now, hold this module or this activity */
const courseHolding = (state, { moduleId, activityId }) => {
  const entry = Object.values(state.projectApi.queries).find(({ endpointName, data }) => endpointName === 'getCourseModules'
    && data?.some((module) => module.id === moduleId || module.activities?.some(({ id }) => id === activityId)));
  return entry?.originalArgs;
};

const show = (courseId, recipe) => courseContentApi.util.updateQueryData('getCourseModules', Number(courseId), recipe);
const send = (endpoint, courseId, body, path) => (dispatch) =>
  dispatch(courseContentApi.endpoints[endpoint].initiate({ courseId: courseId && Number(courseId), body, path })).unwrap();
const asSent = (value) => JSON.parse(JSON.stringify(value));
const isVersionLocked = (error) => error?.status === 403 && error?.data?.error === 'Version locked';
const saved = (message, alert = { color: 'success', variant: 'filled' }) => openSnackbar({ open: true, message, variant: 'alert', alert });
const refused = (message) => openSnackbar({ open: true, message, variant: 'alert', alert: { color: 'error', variant: 'filled' } });
const newVersion = (dispatch, courseId, answer) => {
  if (answer?.courseVersion && courseId) dispatch(courseVersionChanged({ courseId: Number(courseId), version: answer.courseVersion }));
};

export const addModule = (modules, module) => async (dispatch) => {
  try {
    const answer = await dispatch(send('createModule', module.courseId, { module }));
    dispatch(show(module.courseId, () => [...modules, { ...module, id: answer.module.id }]));
    newVersion(dispatch, module.courseId, answer);
    dispatch(saved('Module created successfully'));
  } catch (error) {
    dispatch(refused(isVersionLocked(error) ? error.data.message : errorMessage(error, 'Failed to create module')));
  }
};

export const duplicateModule = (moduleId, modules) => async (dispatch, getState) => {
  const courseId = courseHolding(getState(), { moduleId });
  try {
    const answer = await dispatch(send('duplicateModule', courseId, { moduleId }));
    dispatch(show(courseId, () => [...modules, answer.module]));
    dispatch(saved('Module duplicated successfully'));
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to duplicate module')));
  }
};

export const updateModuleLevel = (moduleId, level) => async (dispatch, getState) => {
  const courseId = courseHolding(getState(), { moduleId });
  try {
    const answer = await dispatch(send('updateModuleLevel', courseId, { moduleId, level }));
    dispatch(show(courseId, (shown) => shown.map((module) => (module.id === answer.module.id ? { ...module, ...answer.module } : module))));
    dispatch(saved(`Module level updated to ${level}`));
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to update module level')));
  }
};

export const editModule = (editedModule, moduleId, modules) => async (dispatch, getState) => {
  const courseId = editedModule.courseId ?? courseHolding(getState(), { moduleId });
  try {
    const shown = asSent(modules);
    shown.splice(shown.findIndex((module) => module.id === editedModule.id), 1, asSent(editedModule));
    dispatch(show(courseId, () => shown));
    const answer = await dispatch(send('updateModule', courseId, { editedModule, moduleId }));
    if (editedModule.courseId) newVersion(dispatch, editedModule.courseId, answer);
    dispatch(saved('Module updated successfully'));
  } catch (error) {
    dispatch(refused(isVersionLocked(error) ? error.data.message : errorMessage(error, 'Failed to update module')));
  }
};

/** Deletes a module */
export const deleteItem = (moduleId, modules) => async (dispatch, getState) => {
  const courseId = courseHolding(getState(), { moduleId });
  try {
    const shown = asSent(modules);
    shown.splice(shown.findIndex((module) => module.id === moduleId), 1);
    dispatch(show(courseId, () => shown));
    const answer = await dispatch(send('deleteModule', courseId, { moduleId }));
    if (answer?.courseId) newVersion(dispatch, answer.courseId, answer);
    dispatch(openSnackbar({ open: true, message: 'Module deleted successfully', variant: 'alert', alert: { color: 'success' }, close: true }));
  } catch (error) {
    dispatch(openSnackbar({
      open: true,
      message: isVersionLocked(error) ? error.data.message : errorMessage(error, 'Failed to delete module'),
      variant: 'alert',
      alert: { color: 'error' },
      close: true
    }));
  }
};

export const updateModulesOrder = (newModulesOrder, courseId) => async (dispatch) => {
  try {
    dispatch(show(courseId, () => newModulesOrder));
    const answer = await dispatch(send('updateModulesOrder', courseId, { modules: newModulesOrder, courseId }));
    dispatch(show(courseId, () => answer.modules));
    dispatch(saved('Module order saved successfully'));
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to update module order')));
  }
};

export const updateModuleContent = (updatedJSONContent, selectedModuleId, editedJSON) => async (dispatch, getState) => {
  const courseId = courseHolding(getState(), { moduleId: selectedModuleId });
  try {
    dispatch(show(courseId, () => asSent(updatedJSONContent)));
    await dispatch(send('updateModuleContent', courseId, { editedJSON, selectedModuleId }));
  } catch {
    // As before: no message
  }
};

export const updateActivitiesOrder = (newActivitiesOrder, moduleIndex, moduleId) => async (dispatch, getState) => {
  const courseId = courseHolding(getState(), { moduleId });
  const showOrder = (activities) => show(courseId, (shown) => { shown[moduleIndex].activities = activities; });
  try {
    dispatch(showOrder(newActivitiesOrder));
    const answer = await dispatch(send('updateActivitiesOrder', courseId, { activities: newActivitiesOrder, moduleId }));
    dispatch(showOrder(answer.activities));
    dispatch(saved('Activity order saved successfully'));
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to update activity order')));
  }
};

/** Answers true when saved; false keeps the caller's dialog open, so nothing typed is lost */
export const createActivity = (activityData) => async (dispatch, getState) => {
  const courseId = courseHolding(getState(), { moduleId: activityData.moduleId });
  try {
    const answer = await dispatch(send('createActivity', courseId, activityData));
    dispatch(show(courseId, (shown) => {
      const module = shown.find(({ id }) => id === activityData.moduleId);
      if (module) (module.activities ??= []).push(answer.activity);
    }));
    newVersion(dispatch, answer.courseId, answer);
    dispatch(saved('Activity created successfully'));
    return true;
  } catch (error) {
    dispatch(refused(isVersionLocked(error) ? error.data.message : errorMessage(error, 'Failed to create activity')));
    return false;
  }
};

/** Answers true when saved; false keeps the caller's dialog open, so nothing typed is lost */
export const updateActivity = (activityId, activityData) => async (dispatch, getState) => {
  const courseId = courseHolding(getState(), { activityId });
  try {
    const answer = await dispatch(send('updateActivity', courseId, { id: activityId, ...activityData }));
    dispatch(show(courseId, (shown) => shown.map((module) => ({
      ...module,
      activities: module.activities?.map((activity) => (activity.id === answer.activity.id ? { ...activity, ...answer.activity } : activity)) || []
    }))));
    newVersion(dispatch, answer.courseId, answer);
    dispatch(saved('Activity updated successfully'));
    return true;
  } catch (error) {
    dispatch(refused(isVersionLocked(error) ? error.data.message : errorMessage(error, 'Failed to update activity')));
    return false;
  }
};

export const deleteActivity = (activityId) => async (dispatch, getState) => {
  const courseId = courseHolding(getState(), { activityId });
  try {
    const answer = await dispatch(send('deleteActivity', courseId, undefined, `?id=${activityId}`));
    dispatch(show(courseId, (shown) => shown.map((module) => ({
      ...module,
      activities: (module.activities || []).filter((activity) => activity.id !== activityId)
    }))));
    newVersion(dispatch, answer.courseId, answer);
    dispatch(saved('Activity deleted successfully'));
  } catch (error) {
    dispatch(refused(isVersionLocked(error) ? error.data.message : errorMessage(error, 'Failed to delete activity')));
  }
};

/** For a screen that saved a course's activity by itself, such as its notes */
export const activitySaved = (activityId) => (dispatch, getState) =>
  dispatch(refreshAnswers(...contentChanged(courseHolding(getState(), { activityId }))));
