import { useCallback, useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { courseApi, courseChanged, courseVersionChanged, errorMessage, SHOWN_IN_PROJECTS } from './courseApi';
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
const change = (builder, url, method = 'POST', { checklist = false } = {}) => builder.mutation({
  query: ({ body, path = '' }) => ({ url: `courses/${url}${path}`, method, body }),
  invalidatesTags: (answer, _, { courseId }) => {
    const id = answer?.courseId ?? courseId;
    // The checklist names each item's module, and a module's deletion takes its items with it
    return checklist ? [...contentChanged(id), id ? checklistOf(id) : 'CourseChecklist'] : contentChanged(id);
  }
});

const checklistOf = (courseId) => ({ type: 'CourseChecklist', id: Number(courseId) });

/**
 * A change to a course's checklist names that course's checklist, and every project's course answers:
 * a project's checklist shows its courses' items. Without its course, every course's checklist.
 */
const checklistChange = (builder, method) => builder.mutation({
  query: ({ body, path = '' }) => ({ url: `courses/checklist-items${path}`, method, body }),
  invalidatesTags: (_, __, { courseId }) => [courseId ? checklistOf(courseId) : 'CourseChecklist', ...SHOWN_IN_PROJECTS]
});

export const courseContentApi = courseApi.enhanceEndpoints({ addTagTypes: ['CourseModules', 'CourseChecklist'] }).injectEndpoints({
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
    updateModule: change(builder, 'db-update-module', 'POST', { checklist: true }),
    deleteModule: change(builder, 'db-delete-module', 'POST', { checklist: true }),
    updateModulesOrder: change(builder, 'update-module-order'),
    updateModuleContent: change(builder, 'db-update-module-content'),
    updateActivitiesOrder: change(builder, 'update-activity-order'),
    createActivity: change(builder, 'createActivity'),
    updateActivity: change(builder, 'updateActivity', 'PUT'),
    deleteActivity: change(builder, 'deleteActivity', 'DELETE'),

    /** A course's checklist items */
    getCourseChecklist: builder.query({
      query: (courseId) => `courses/checklist-items?courseId=${courseId}`,
      providesTags: (_, __, courseId) => [checklistOf(courseId)]
    }),
    createChecklistItem: checklistChange(builder, 'POST'),
    updateChecklistItem: checklistChange(builder, 'PUT'),
    deleteChecklistItem: checklistChange(builder, 'DELETE')
  })
});

const NO_MODULES = [];

/**
 * A course's modules, asked again each time the course page opens or shows another course: loading until
 * the first answer since then is there (none is needed while the page doesn't know its course yet).
 * `currentData`, not `data`: when the page goes from one course to another (the search, for example, keeps
 * the page open), `data` is still the first course's until the second one's answer is there, and stays it
 * when that answer fails. The modules shown are always the course's of the address, or none.
 */
export const useCourseModulesOnOpen = (courseId) => {
  const [asked, setAsked] = useState(() => ({ courseId, at: Date.now() }));
  if (asked.courseId !== courseId) setAsked({ courseId, at: Date.now() }); // another course: wait for its answer again
  const [answeredFor, setAnsweredFor] = useState(null);
  const { currentData, fulfilledTimeStamp = 0, isError, isFetching, refetch } = courseContentApi.useGetCourseModulesQuery(
    Number(courseId), { skip: !courseId, refetchOnMountOrArgChange: true }
  );
  const done = asked.courseId === courseId && (!courseId || fulfilledTimeStamp >= asked.at || (isError && !isFetching));
  useEffect(() => { if (done) setAnsweredFor(courseId); }, [done, courseId]);
  return {
    modules: currentData ?? NO_MODULES,
    loading: !(answeredFor === courseId || done) || (isFetching && !currentData),
    failed: isError && !currentData, // no modules to show: not the same as a course without any
    askAgain: refetch
  };
};

/** A course's modules, for a part of the course page: the page has asked for them already. Never another course's */
export const useCourseModules = (courseId) =>
  courseContentApi.useGetCourseModulesQuery(Number(courseId), { skip: !courseId }).currentData ?? NO_MODULES;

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
    dispatch(refused(errorMessage(error, 'Failed to create module')));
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
    return true;
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to update module')));
    return false;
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
      message: errorMessage(error, 'Failed to delete module'),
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
    dispatch(refused(errorMessage(error, 'Failed to create activity')));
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
    dispatch(refused(errorMessage(error, 'Failed to update activity')));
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
    dispatch(refused(errorMessage(error, 'Failed to delete activity')));
  }
};

// ==============================|| ACTIVITY NOTES ||============================== //

/**
 * Saves an activity's notes. Answers { saved: true }, or { saved: false, reason } when the server
 * refuses (a locked version, for example): the screen then keeps the notes as not saved.
 */
export const saveActivityNotes = (activityId, notes) => async (dispatch, getState) => {
  const courseId = courseHolding(getState(), { activityId });
  try {
    const answer = await dispatch(send('updateActivity', courseId, { id: activityId, content: notes }));
    dispatch(show(courseId, (shown) => shown.map((module) => ({
      ...module,
      activities: module.activities?.map((activity) => (activity.id === answer.activity?.id ? { ...activity, ...answer.activity } : activity)) || []
    }))));
    newVersion(dispatch, answer.courseId, answer);
    return { saved: true };
  } catch (error) {
    return { saved: false, reason: errorMessage(error, 'Failed to save notes') };
  }
};

// ==============================|| A COURSE'S CHECKLIST ||============================== //

/** The course whose checklist, on the screen now, holds this item */
const courseOfItem = (state, itemId) => Object.values(state.projectApi.queries)
  .find(({ endpointName, data }) => endpointName === 'getCourseChecklist' && data?.some(({ id }) => id === itemId))?.originalArgs;

const showChecklist = (courseId, recipe) => courseContentApi.util.updateQueryData('getCourseChecklist', Number(courseId), recipe);
const sendChecklist = (endpoint, courseId, body, path) => (dispatch) =>
  dispatch(courseContentApi.endpoints[endpoint].initiate({ courseId: courseId && Number(courseId), body, path })).unwrap();

/**
 * A course's checklist, asked for each time the checklist tab is opened, as before.
 * `loading` is true while that answer is on its way; a change on the tab doesn't show it again.
 */
export const useCourseChecklist = (courseId) => {
  // `currentData`: the checklist of the course of the address, never the one of the course before it
  const [ask, { currentData, originalArgs, isError }] = courseContentApi.useLazyGetCourseChecklistQuery();
  const [loading, setLoading] = useState(false);
  const open = useCallback(async () => {
    setLoading(true);
    try {
      await ask(Number(courseId)).unwrap();
    } catch {
      // The page says so, in the place of the list
    } finally {
      setLoading(false);
    }
  }, [ask, courseId]);
  // Opened for one course and the page shows another now: ask for the other one's
  useEffect(() => {
    if (originalArgs !== undefined && courseId && originalArgs !== Number(courseId)) open();
  }, [courseId]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = originalArgs === Number(courseId) ? currentData : undefined;
  return { checklistItems: items ?? NO_ITEMS, checklistLoading: loading, checklistFailed: isError && !items, openChecklist: open };
};
const NO_ITEMS = [];

/** Answers true when saved; false keeps the form open, so nothing typed is lost. As does updateChecklistItem */
export const createChecklistItem = (itemData) => async (dispatch) => {
  try {
    const item = await dispatch(sendChecklist('createChecklistItem', itemData.courseId, itemData));
    dispatch(showChecklist(itemData.courseId, (items) => { items.push(item); }));
    dispatch(saved('Checklist item created successfully'));
    return true;
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to create checklist item')));
    return false;
  }
};

export const updateChecklistItem = (itemData) => async (dispatch, getState) => {
  const { id, ...data } = itemData;
  const courseId = itemData.courseId ?? courseOfItem(getState(), id);
  try {
    const item = await dispatch(sendChecklist('updateChecklistItem', courseId, data, `?id=${id}`));
    dispatch(showChecklist(courseId, (items) => {
      const index = items.findIndex((shown) => shown.id === item.id);
      if (index !== -1) items[index] = item;
    }));
    dispatch(saved('Checklist item updated successfully'));
    return true;
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to update checklist item')));
    return false;
  }
};

export const deleteChecklistItem = (itemId) => async (dispatch, getState) => {
  const courseId = courseOfItem(getState(), itemId);
  try {
    await dispatch(sendChecklist('deleteChecklistItem', courseId, undefined, `?id=${itemId}`));
    dispatch(showChecklist(courseId, (items) => items.filter(({ id }) => id !== itemId)));
    dispatch(saved('Checklist item deleted successfully'));
  } catch (error) {
    dispatch(refused(errorMessage(error, 'Failed to delete checklist item')));
  }
};
