/**
 * The import of a training plan into a project's agenda. It plans every session first, without the
 * database, and then writes them all in a few questions: an import with hundreds of sessions takes no
 * more of them than a small one.
 */

import { trainingPlanWhere } from '../learning/ownLearning.js';
import { createPlaces, readWorkingHours, toWorkingDay } from './importSchedule.js';
import { projectClock } from './projectClock.js';
import { membersStillIn } from './projectMembers.js';

const GREY = '#9E9E9E';
const ORANGE = '#FFA726';
const BLUE = '#2196F3';

/** What readTrainingPlan needs from each plan item. */
const ROLES = { course_participant_roles: { select: { roleId: true } } };
const COURSE = { select: { id: true, title: true, duration: true, ...ROLES } };

/**
 * The training plans that can be imported into a project: its own, and the ones of its curriculums that
 * weren't made for another project. The import window lists these, and the import takes no other.
 */
export function importablePlans(subOrganizationIds, projectId) {
  return {
    AND: [
      trainingPlanWhere(subOrganizationIds),
      { OR: [{ projectId }, { projectId: null, curriculum: { project_curriculums: { some: { projectId } } } }] }
    ]
  };
}

/** The training plan with its days and items, or null when it can't be imported into this project. */
export function readTrainingPlan(db, id, subOrganizationIds, projectId) {
  const ownContent = { sub_organizationId: { in: subOrganizationIds } };
  return db.training_plans.findFirst({
    where: { id, ...importablePlans(subOrganizationIds, projectId) },
    select: {
      id: true,
      title: true,
      days: {
        orderBy: { dayNumber: 'asc' },
        select: {
          dayNumber: true,
          modules: {
            // A plan item that names another organization's course, module or activity is left out
            where: {
              AND: [
                { OR: [{ courseId: null }, { course: ownContent }] },
                { OR: [{ moduleId: null }, { module: { course: ownContent } }] },
                { OR: [{ supportActivityId: null }, { supportActivity: { curriculum: ownContent } }] }
              ]
            },
            orderBy: { moduleOrder: 'asc' },
            select: {
              supportActivityId: true,
              customTitle: true,
              customDuration: true,
              course: COURSE,
              module: { select: { duration: true, course: COURSE } },
              supportActivity: { select: { title: true, duration: true } }
            }
          }
        }
      }
    }
  });
}

/** The groups of a project, each with the people in it who are still in the project: their enrolment, and their role. */
export async function readGroups(db, projectId) {
  const groups = await db.groups.findMany({
    where: { projectId },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      groupName: true,
      chipColor: true,
      participants: { select: { participant: { select: { id: true, status: true, participant: { select: { roleId: true } } } } } }
    }
  });
  return groups.map(({ participants, ...group }) => ({
    ...group,
    people: membersStillIn(participants).map(({ participant }) => ({ enrolleeId: participant.id, roleId: participant.participant.roleId }))
  }));
}

/**
 * The courses and support activities of a plan day, in their order. A course is in it once, with the length of all its
 * modules of that day together. The course's own length counts when the plan has none for them.
 */
function itemsOf(planDay) {
  const items = [];
  for (const { supportActivityId, supportActivity, customTitle, customDuration, ...item } of planDay.modules) {
    const course = item.course ?? item.module?.course;
    if (supportActivityId) {
      items.push({ activityId: supportActivityId, title: customTitle || supportActivity?.title || 'Support Activity', duration: customDuration || supportActivity?.duration });
    } else if (course) {
      let ofDay = items.find(({ courseId }) => courseId === course.id);
      if (!ofDay) {
        ofDay = { courseId: course.id, title: course.title || customTitle || 'Course', duration: 0, roleIds: course.course_participant_roles.map(({ roleId }) => roleId) };
        items.push(ofDay);
      }
      ofDay.duration += customDuration || item.module?.duration || 0;
      ofDay.ownDuration = course.duration;
    }
  }
  return items.map(({ ownDuration, ...item }) => ({ ...item, duration: item.duration || ownDuration }));
}

const isSameDay = (one, other) => new Date(one).setUTCHours(0, 0, 0, 0) === new Date(other).setUTCHours(0, 0, 0, 0);

/** A session that was planned on the project's clock. It stays as long as it was planned. */
function atItsMoment(session, clock) {
  const start = clock.toMoment(session.start);
  return { ...session, start, end: new Date(start.getTime() + (session.end - session.start)), timezone: clock.timeZone };
}

/**
 * Every session of an import, and in a sentence each what is left for the person to do. It is planned on the
 * project's clock, and each session is turned into its real moment at the end.
 * @param {object} plan - From readTrainingPlan
 * @param {object} project
 * @param {object} project.settings - With a start date, and hours that requireImportHours accepts
 * @param {object[]} project.groups - From readGroups, only those to import for
 * @param {{start: Date, end: Date}[]|null} project.agenda - The sessions to plan around. With null, not even around its own
 * @param {number[]} roleIds - With roles in it, a course that asks for some of them is only for the people who have one
 * @returns {{ sessions: { start: Date, end: Date, timezone: string, enrolleeIds: number[] }[], warnings: string[], timezone: string }}
 */
export function planImport(plan, { settings, groups, agenda }, roleIds = []) {
  const hours = readWorkingHours(settings);
  const clock = projectClock(settings.timezone);
  const firstDay = new Date(clock.chosenDay(settings.startDate));
  const places = createPlaces(hours, firstDay);
  const busy = (agenda ?? []).map(({ start, end }) => ({ start: clock.at(start), end: clock.at(end) }));
  busy.forEach(places.take);
  const sessions = [];
  const warnings = [];

  const add = (session) => {
    sessions.push(session);
    if (!agenda) return;
    busy.push(session);
    places.take(session);
  };

  for (const planDay of plan.days) {
    // Day 1 is the project's first day, day 2 the one after it, each of them or the first working day after it
    const day = new Date(firstDay);
    day.setUTCDate(day.getUTCDate() + planDay.dayNumber - 1);
    let from = toWorkingDay(day, hours.workingDays);
    from.setUTCHours(0, hours.start, 0, 0);
    const [lunchStart, lunchEnd] = [hours.lunch?.start, hours.lunch?.end].map((minute) => new Date(new Date(from).setUTCHours(0, minute, 0, 0)));
    const before = sessions.length;

    /** The next free time for an item. Without one it is named in the warnings. */
    const place = (item, what, group) => {
      const found = places.find(from, item.duration);
      if (!found) {
        warnings.push(`${what} doesn't fit into the project's working hours${group ? ` for the group "${group.groupName}"` : ''}. Add it to the agenda by hand.`);
        return;
      }
      for (const time of found) add({ ...time, item, group, enrolleeIds: group?.enrolleeIds ?? [] });
      from = found.at(-1).end;
    };

    for (const item of itemsOf(planDay)) {
      const what = `The ${item.courseId ? 'course' : 'support activity'} "${item.title}"`;
      if (!(item.duration > 0)) {
        warnings.push(`${what} has no duration, so it is not in the agenda. Add it by hand.`);
      } else if (!item.courseId) {
        place(item, what);
      } else {
        // One group after the other
        const needed = item.roleIds.filter((roleId) => roleIds.includes(roleId));
        for (const group of groups) {
          const people = group.people.filter(({ roleId }) => needed.length === 0 || needed.includes(roleId));
          if (people.length === 0 && needed.length > 0) {
            warnings.push(`No participants in group "${group.groupName}" match required roles for "${item.title}" - skipping group`);
          } else {
            place(item, what, { ...group, enrolleeIds: people.map(({ enrolleeId }) => enrolleeId) });
          }
        }
      }
    }

    // A lunch break on a day with sessions, unless something else is in the agenda at that time
    const isTaken = busy.some(({ start, end }) => isSameDay(start, lunchStart) && lunchStart < end && lunchEnd > start);
    if (hours.lunch && sessions.length > before && !isTaken) {
      add({ start: lunchStart, end: lunchEnd, lunchOfDay: planDay.dayNumber, enrolleeIds: [] });
    }
  }
  return { sessions: sessions.map((session) => atItsMoment(session, clock)), warnings, timezone: clock.timeZone };
}

/** A planned session as the agenda keeps it. */
function toEvent({ start, end, timezone, item, group, lunchOfDay }, projectId, plan) {
  const color = lunchOfDay ? GREY : (group ? group.chipColor || BLUE : ORANGE);
  const kind = item?.courseId ? 'course' : 'supportActivity';
  const audit = (source) => [{ action: 'created', timestamp: new Date().toISOString(), source, trainingPlanId: plan.id }];
  return {
    title: lunchOfDay ? 'Lunch Break' : [item.title, group?.groupName].filter((part) => part !== undefined).join(' - '),
    start,
    end,
    timezone,
    eventType: item?.courseId ? 'course' : 'other',
    courseId: item?.courseId ?? null,
    projectId,
    extendedProps: lunchOfDay ? {
      notes: `Auto-created lunch break for training day ${lunchOfDay}`,
      trainingPlanId: plan.id,
      itemType: 'lunchBreak',
      dayNumber: lunchOfDay,
      isLunchBreak: true,
      audit: audit('training_plan_import_lunch')
    } : {
      notes: `Auto-imported from training plan "${plan.title}"`,
      trainingPlanId: plan.id,
      itemType: kind,
      itemId: item.courseId ?? item.activityId,
      groupId: group?.id ?? null,
      groupName: group?.groupName ?? null,
      isSupportActivity: !item.courseId,
      audit: audit('training_plan_import')
    },
    eventStatus: 'scheduled',
    allDay: false,
    color,
    backgroundColor: color,
    editable: true
  };
}

/** Write the planned sessions, each with its group and the people in it. Call it in a transaction. */
export async function saveSessions(tx, sessions, projectId, plan) {
  const peopleOf = new Map(sessions.filter(({ group }) => group).map(({ item, group, enrolleeIds }) => [`${item.courseId} ${group.id}`, enrolleeIds]));
  const saved = await tx.events.createManyAndReturn({
    data: sessions.map((session) => toEvent(session, projectId, plan)),
    select: { id: true, courseId: true, extendedProps: true }
  });
  // The rows can come back in any order: each says itself which course and group it is for
  const ofGroups = saved.filter(({ extendedProps }) => extendedProps.groupId);
  await tx.event_groups.createMany({ data: ofGroups.map(({ id, extendedProps }) => ({ eventsId: id, groupId: extendedProps.groupId })) });
  await tx.event_attendees.createMany({
    data: ofGroups.flatMap(({ id, courseId, extendedProps }) => peopleOf.get(`${courseId} ${extendedProps.groupId}`)
      .map((enrolleeId) => ({ eventsId: id, enrolleeId, attendance_status: 'scheduled', createdBy: 'system' })))
  });
}
