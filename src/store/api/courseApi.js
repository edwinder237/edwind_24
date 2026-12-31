import { useState } from 'react';
import { projectApi, refreshAnswers } from './projectApi';
import { openSnackbar } from '../reducers/snackbar';

// ==============================|| COURSES: WHAT A CHANGE REFRESHES ||============================== //
//
// The same rules as for the project answers (projectApi.js). The course list carries every course's ID,
// and a change names its course and the answers that show what it changed. A course doesn't know the
// projects it is in, so a change to what a course shows names the answers of every project that show a
// course: too wide rather than too narrow. Only what is on the screen is asked again; the rest is just
// no longer kept.

const LIST = { type: 'Course', id: 'LIST' };
const course = (id) => ({ type: 'Course', id: Number(id) });

/** Every project's answers that show a course, and the curriculums */
export const SHOWN_IN_PROJECTS = Object.freeze(['Project', 'GroupCurriculum', 'Curriculum']);

/** A course's own details changed: its name, its state, or whether it is there at all */
export const courseChanged = (id) => [LIST, course(id), ...SHOWN_IN_PROJECTS];

/** Show the saved course at once, as the old store did, until the new list is there */
const showSaved = (change) => async (arg, { dispatch, queryFulfilled }) => {
  try {
    const { data } = await queryFulfilled;
    dispatch(courseApi.util.updateQueryData('getCourses', undefined, (courses) => change(courses, data, arg)));
  } catch {
    // Not saved: nothing to show
  }
};
const replaceSaved = (courses, { course: saved }) => {
  const index = courses.findIndex(({ id }) => id === saved?.id);
  if (index !== -1) courses[index] = saved;
};

export const courseApi = projectApi.enhanceEndpoints({ addTagTypes: ['Course'] }).injectEndpoints({
  endpoints: (builder) => ({
    /** The organisation's active courses, for the course list and the course pages */
    getCourses: builder.query({
      query: () => 'courses/fetchCourses',
      providesTags: (courses = []) => [LIST, ...courses.map(({ id }) => course(id))]
    }),

    createCourse: builder.mutation({
      query: (courseData) => ({ url: 'courses/createCourse', method: 'POST', body: courseData }),
      // A new course is in no project yet
      invalidatesTags: [LIST],
      onQueryStarted: showSaved((courses, { course: saved }) => { if (saved) courses.push(saved); })
    }),

    updateCourse: builder.mutation({
      query: (courseData) => ({ url: 'courses/updateCourse', method: 'PUT', body: courseData }),
      invalidatesTags: (_, __, { id }) => courseChanged(id),
      onQueryStarted: showSaved(replaceSaved)
    }),

    deleteCourse: builder.mutation({
      query: (courseId) => ({ url: `courses/deleteCourse?id=${courseId}`, method: 'DELETE' }),
      invalidatesTags: (_, __, courseId) => courseChanged(courseId),
      onQueryStarted: showSaved((courses, _, courseId) => {
        const index = courses.findIndex(({ id }) => id === courseId);
        if (index !== -1) courses.splice(index, 1);
      })
    }),

    deactivateCourse: builder.mutation({
      query: (courseId) => ({ url: `courses/deactivateCourse?id=${courseId}`, method: 'PUT' }),
      invalidatesTags: (_, __, courseId) => courseChanged(courseId),
      onQueryStarted: showSaved(replaceSaved)
    }),

    activateCourse: builder.mutation({
      query: (courseId) => ({ url: `courses/activateCourse?id=${courseId}`, method: 'PUT' }),
      invalidatesTags: (_, __, courseId) => courseChanged(courseId),
      onQueryStarted: showSaved(replaceSaved)
    })
  })
});

export const { useGetCoursesQuery } = courseApi;

/** For a page that asks for the list each time it opens, as before: loading until that answer is there */
export const useCoursesOnOpen = () => {
  const [openedAt] = useState(() => Date.now());
  const { fulfilledTimeStamp = 0, isError, isFetching } = useGetCoursesQuery(undefined, { refetchOnMountOrArgChange: true });
  return { loading: !(fulfilledTimeStamp >= openedAt || (isError && !isFetching)) };
};

// ==============================|| FOR THE SCREENS ||============================== //
//
// The screens call these as they called the old store's actions: the same answers, messages and errors.

export const errorMessage = (error, fallback = 'An error occurred') =>
  error?.data?.message || error?.data?.error || error?.error || fallback;

const change = (endpoint, arg) => (dispatch) => dispatch(courseApi.endpoints[endpoint].initiate(arg)).unwrap();

/** The plan's limits: a refusal for one opens the plan dialog, as the app's other requests do (utils/axios.js) */
export const planLimits = {
  show: (refusal) => import('contexts/ResourceLimitContext').then(({ showResourceLimitError }) => showResourceLimitError(refusal))
};

/** Answers { success, courseId, message }, or { success: false, error } */
export const createCourse = (courseData) => async (dispatch) => {
  try {
    const data = await dispatch(change('createCourse', courseData));
    return { success: true, courseId: data.courseId, message: data.message };
  } catch (error) {
    if (error?.status === 403 && error.data) await planLimits.show(error.data).catch(() => {});
    return { success: false, error: errorMessage(error) };
  }
};

/** Shows its own message, saved or not */
export const updateCourse = (courseData) => async (dispatch) => {
  try {
    await dispatch(change('updateCourse', courseData));
    dispatch(openSnackbar({
      open: true,
      message: 'Course updated successfully',
      variant: 'alert',
      alert: { color: 'success', variant: 'filled' }
    }));
  } catch (error) {
    const isVersionLocked = error?.status === 403 && error?.data?.error === 'Version locked';
    const message = isVersionLocked ? error.data.message : errorMessage(error, 'Failed to update course');
    dispatch(openSnackbar({
      open: true,
      message,
      variant: 'alert',
      alert: { color: 'error', variant: 'filled' }
    }));
  }
};

/** Throws an error with the reason when the course is not deleted */
export const deleteCourse = (courseId) => async (dispatch) => {
  try {
    const data = await dispatch(change('deleteCourse', courseId));
    if (data?.success === false) throw { data };
  } catch (error) {
    throw new Error(error?.data?.message || error?.message || 'Failed to delete course');
  }
};

/** Throws an error with the reason when the course is not changed */
export const deactivateCourse = (courseId) => async (dispatch) => {
  try {
    await dispatch(change('deactivateCourse', courseId));
  } catch (error) {
    throw new Error(errorMessage(error));
  }
};

/** Throws an error with the reason when the course is not changed */
export const activateCourse = (courseId) => async (dispatch) => {
  try {
    await dispatch(change('activateCourse', courseId));
  } catch (error) {
    throw new Error(errorMessage(error));
  }
};

/** For a screen that saved a course by itself */
export const courseSaved = (courseId) => refreshAnswers(...courseChanged(courseId));

/** For a screen that added courses by itself, such as a copy */
export const coursesAdded = () => refreshAnswers(LIST);

/** A change to a course's content gave it a new version: show it in the list at once */
export const courseVersionChanged = ({ courseId, version }) =>
  courseApi.util.updateQueryData('getCourses', undefined, (courses) => {
    const shown = courses.find(({ id }) => id === courseId);
    if (shown) shown.version = version;
  });
