/**
 * The days of a training plan: what a route accepts of them, and how they are saved.
 * Whether what they point to is the organisation's own says verifyPlanReferences (ownLearning.js).
 */

import { LONG, anyRecord, day, id, listOf, number, optional, recordOf, text } from '../api/accepts.js';

/** Kept whole, as it was planned: a list, or what an older plan has */
const asPlanned = (what) => ({ what, read: (value) => anyRecord(what).read({ value }).value });

/**
 * The days of a training plan, as a route accepts them: each with its parts, and a part with the numbers of what it
 * is made of.
 */
export const PLAN_DAYS = listOf('The list of days', recordOf('a day', {
  dayTitle: optional(text('its title')),
  dayDescription: optional(text('its description', { max: LONG })),
  date: optional(day('its date', { anyYear: true })),
  modules: optional(listOf('its list of parts', recordOf('a part', {
    moduleId: optional(id('its module')),
    courseId: optional(id('its course')),
    supportActivityId: optional(id('its support activity')),
    title: optional(text('its title')),
    duration: optional(number('its length', { whole: true })),
    activities: optional(asPlanned('its activities')),
    learningObjectives: optional(asPlanned('its objectives')),
    notes: optional(text('its notes', { max: LONG })),
  })), { empty: [] }),
}), { max: 5000 });

/**
 * Prisma nested create for checked plan days.
 */
export function planDaysCreate(days) {
  return days.map(({ modules = [], ...planDay }, dayIndex) => ({
    ...planDay,
    dayNumber: dayIndex + 1,
    modules: {
      create: modules.map(({ title, duration, ...part }, partIndex) => ({ ...part, customTitle: title, customDuration: duration, moduleOrder: partIndex + 1 })),
    },
  }));
}
