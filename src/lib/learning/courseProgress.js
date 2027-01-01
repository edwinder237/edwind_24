import { formatDuration, getModuleDisplayDuration } from '../../utils/durationCalculations.js';

/** What a course is read with, for its length and its progress */
export const MODULES_WITH_LENGTH = { select: { id: true, activities: { select: { duration: true } } } };

/** The length of a course in minutes, as its activities make it */
export const minutesOf = ({ modules }) => modules.reduce((total, module) => total + getModuleDisplayDuration(module), 0);

/** The same in words; none when no activity has one */
export const lengthOf = (course) => {
  const minutes = minutesOf(course);
  return minutes > 0 ? formatDuration(minutes) : null;
};

/**
 * How far a course is for somebody, over all of their sessions of it in a project: a module counts once, in whichever
 * session it was done. A module without activities doesn't count, there is nothing to do in it, unless the course has
 * only such modules.
 *
 * @param {Array<{ id: number, activities: Array }>} modules - Those of the course
 * @param {Array<{ event_module_progress: Array<{ moduleId: number }> }>} sessions - With their modules that are done
 * @returns {{ totalModules: number, completedModules: number, isDone: boolean }} The modules with activities, and whether nothing is left
 */
export function modulesDone(modules, sessions) {
  const done = new Set(sessions.flatMap((session) => session.event_module_progress.map(({ moduleId }) => moduleId)));
  const counted = modules.filter(({ activities }) => activities.length > 0);
  const needed = counted.length > 0 ? counted : modules;
  const isDone = needed.length > 0 && needed.every(({ id }) => done.has(id));
  return { totalModules: counted.length, completedModules: counted.filter(({ id }) => done.has(id)).length, isDone };
}
