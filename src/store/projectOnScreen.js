/**
 * The shared project stores hold one project at a time: the one whose page is open. The page names it
 * (settings.currentProjectId). An answer about another project, arriving after the page changed,
 * must not go into those stores. With no project page open, nothing shows them and any answer may.
 *
 * @param {Object} state - The whole Redux state
 * @param {number|string} projectId - The project the answer is about
 * @returns {boolean}
 */
export const isProjectOnScreen = (state, projectId) => {
  const onScreen = state.settings?.currentProjectId;
  return !onScreen || Number(onScreen) === Number(projectId);
};
