/**
 * Learning content that a request names: courses, modules, curriculums, training plans, activities.
 *
 * `db` is req.db, or that of a transaction: a record of another organisation is not found, the same as one that does
 * not exist.
 */

import { NotFoundError, ValidationError } from '../errors/index.js';
import { toId } from '../calendar/eventLinks.js';
import { leadsToOwn } from '../prisma/olderLinks.js';

/**
 * The caller's sub-organisations, as whole numbers.
 * @param {Object} orgContext - req.orgContext
 * @returns {number[]}
 */
export function subOrgIdsOf(orgContext) {
  const ids = orgContext?.subOrganizationIds;
  return Array.isArray(ids) ? ids.filter((id) => Number.isInteger(id)) : [];
}

/**
 * A required id from a request.
 * @param {unknown} value
 * @param {string} label - For the error, e.g. 'course'
 * @returns {number}
 * @throws {ValidationError}
 */
export function readId(value, label) {
  const id = toId(value);
  if (id === null) {
    throw new ValidationError(`Invalid ${label}`);
  }
  return id;
}

/**
 * A required list of ids from a request, without repeats.
 * @param {unknown} values
 * @param {string} label
 * @returns {number[]}
 * @throws {ValidationError}
 */
export function readIdList(values, label) {
  if (!Array.isArray(values)) {
    throw new ValidationError(`Invalid ${label} list`);
  }
  return [...new Set(values.map((value) => readId(value, label)))];
}

/**
 * The caller's own course, or "not found".
 * @param {Object} db
 * @param {number} courseId
 * @returns {Promise<{ id: number }>}
 */
export async function requireCourse(db, courseId) {
  const course = await db.courses.findFirst({ where: { id: courseId }, select: { id: true } });
  if (!course) throw new NotFoundError('Course not found');
  return course;
}

/**
 * The caller's own module (through its course), or "not found".
 * @param {Object} db
 * @param {number} moduleId
 * @returns {Promise<{ id: number, courseId: number }>}
 */
export async function requireModule(db, moduleId) {
  const module = await db.modules.findFirst({ where: { id: moduleId }, select: { id: true, courseId: true } });
  if (!module) throw new NotFoundError('Module not found');
  return module;
}

/**
 * Every module in the list is one of the given course's, or "not found" for
 * the whole list.
 * @param {Object} db
 * @param {number} courseId - Already checked to be the caller's own
 * @param {number[]} moduleIds - Without repeats
 */
export async function requireCourseModules(db, courseId, moduleIds) {
  if (moduleIds.length === 0) return;
  const found = await db.modules.findMany({
    where: { id: { in: moduleIds }, courseId },
    select: { id: true },
  });
  if (found.length !== moduleIds.length) throw new NotFoundError('Module not found');
}

/**
 * The caller's own curriculum, or "not found".
 * @param {Object} db
 * @param {number} curriculumId
 * @returns {Promise<{ id: number }>}
 */
export async function requireCurriculum(db, curriculumId) {
  const curriculum = await db.curriculums.findFirst({ where: { id: curriculumId }, select: { id: true } });
  if (!curriculum) throw new NotFoundError('Curriculum not found');
  return curriculum;
}

/**
 * Every curriculum in the list is the caller's own, or "not found".
 * @param {Object} db
 * @param {number[]} curriculumIds - Without repeats
 */
export async function requireCurriculums(db, curriculumIds) {
  if (curriculumIds.length === 0) return;
  const found = await db.curriculums.findMany({ where: { id: { in: curriculumIds } }, select: { id: true } });
  if (found.length !== curriculumIds.length) throw new NotFoundError('Curriculum not found');
}

// ---------- curriculum assignments of a course ----------

/**
 * The caller's curriculums, and those of them the course is in.
 * Links to another organisation's curriculum are not shown.
 */
export async function listCurriculumAssignments(db, courseIdInput) {
  const courseId = readId(courseIdInput, 'course');
  await requireCourse(db, courseId);

  const [availableCurriculums, courseCurriculums] = await Promise.all([
    db.curriculums.findMany({
      select: { id: true, title: true, description: true, _count: { select: { curriculum_courses: true } } },
      orderBy: { title: 'asc' },
    }),
    db.curriculum_courses.findMany({
      where: { courseId },
      include: { currculum: { select: { id: true, title: true, description: true } } },
    }),
  ]);
  return { availableCurriculums, courseCurriculums };
}

/**
 * Sets which of the caller's curriculums a course is in. Course and every
 * curriculum are checked first; only links to the caller's own curriculums
 * are replaced, any other link is left as it is.
 */
export async function saveCurriculumAssignments(db, courseIdInput, curriculumIdsInput) {
  const courseId = readId(courseIdInput, 'course');
  const curriculumIds = readIdList(curriculumIdsInput, 'curriculum');
  await requireCourse(db, courseId);
  await requireCurriculums(db, curriculumIds);

  await db.$transaction(async (tx) => {
    await tx.curriculum_courses.deleteMany({ where: { courseId } });
    if (curriculumIds.length > 0) {
      await tx.curriculum_courses.createMany({
        data: curriculumIds.map((curriculumId) => ({ curriculumId, courseId })),
      });
    }
  });
}

// ---------- training plans ----------

/**
 * The training plans that a request asks for.
 * @param {Object} query - { id, curriculumId, projectId }, checked
 * @returns {Object} The `where`
 */
export function trainingPlanWhere({ id, curriculumId, projectId } = {}) {
  if (id !== undefined) return { id };
  if (curriculumId === undefined) return {};
  return { curriculumId, ...(projectId !== undefined && { projectId }) };
}

/** What to return with each training plan: of the project only its id and title */
export const TRAINING_PLAN_INCLUDE = Object.freeze({
  days: {
    include: {
      modules: {
        include: {
          module: { include: { course: true, activities: true, module_objectives: true } },
          course: { include: { modules: true, course_objectives: true } },
          supportActivity: true,
        },
        orderBy: { moduleOrder: 'asc' },
      },
    },
    orderBy: { dayNumber: 'asc' },
  },
  curriculum: {
    include: {
      curriculum_courses: {
        include: {
          course: {
            include: {
              modules: {
                include: { activities: true, module_objectives: true },
                orderBy: { moduleOrder: 'asc' },
              },
              course_objectives: true,
            },
          },
        },
      },
      supportActivities: true,
    },
  },
  project: { select: { id: true, title: true } },
});

/** A plan of the caller's own: its project too, if it has one. To ask for with `project` */
export const isOwnPlan = (plan) => leadsToOwn(plan, ['project']);

/** What a plan shows of its days: without a part that an older link takes to another organisation's content */
export const withOwnParts = (plan) => ({
  ...plan,
  days: plan.days.map((day) => ({ ...day, modules: day.modules.filter((part) => leadsToOwn(part, ['module', 'course', 'supportActivity'])) })),
});

// ---------- training plan changes ----------

/**
 * The caller's own project, or "not found".
 */
export async function requireProject(db, projectId) {
  const project = await db.projects.findFirst({ where: { id: projectId }, select: { id: true } });
  if (!project) throw new NotFoundError('Project not found');
  return project;
}

/**
 * The caller's own training plan (own curriculum, and own project if any), or "not found".
 */
export async function requireTrainingPlan(db, planId) {
  const plan = await db.training_plans.findFirst({ where: { id: planId }, select: { id: true, curriculumId: true, projectId: true, project: { select: { id: true } } } });
  if (!plan || !isOwnPlan(plan)) throw new NotFoundError('Training plan not found');
  return plan;
}

/**
 * Every module, course and support activity a plan's days point to is the
 * organisation's own, or "not found".
 */
export async function verifyPlanReferences(db, days) {
  for (const [model, key, label] of [['modules', 'moduleId', 'Module'], ['courses', 'courseId', 'Course'], ['supportActivities', 'supportActivityId', 'Support activity']]) {
    const ids = [...new Set(days.flatMap(({ modules = [] }) => modules.map((part) => part[key])).filter(Boolean))];
    if (ids.length === 0) continue;
    const found = await db[model].findMany({ where: { id: { in: ids } }, select: { id: true } });
    if (found.length !== ids.length) throw new NotFoundError(`${label} not found`);
  }
}

/** What to return with a created or updated plan: the project as id and title only. */
export const TRAINING_PLAN_RESULT_INCLUDE = {
  days: {
    include: { modules: { include: { module: true, course: true, supportActivity: true } } },
    orderBy: { dayNumber: 'asc' },
  },
  curriculum: true,
  project: { select: { id: true, title: true } },
};

// ---------- activities ----------

/**
 * The caller's own activity (through its module's course), or "not found".
 * @param {Object} db
 * @param {number} activityId
 * @returns {Promise<{ id: number, moduleId: number }>}
 */
export async function requireActivity(db, activityId) {
  const activity = await db.activities.findFirst({ where: { id: activityId }, select: { id: true, moduleId: true } });
  if (!activity) throw new NotFoundError('Activity not found');
  return activity;
}

/**
 * Every activity in the list is one of the given module's, or "not found" for
 * the whole list.
 * @param {Object} db
 * @param {number} moduleId - Already checked to be the caller's own
 * @param {number[]} activityIds - Without repeats
 */
export async function requireModuleActivities(db, moduleId, activityIds) {
  if (activityIds.length === 0) return;
  const found = await db.activities.findMany({
    where: { id: { in: activityIds }, moduleId },
    select: { id: true },
  });
  if (found.length !== activityIds.length) throw new NotFoundError('Activity not found');
}
