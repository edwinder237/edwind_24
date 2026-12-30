/**
 * Own learning content: courses, modules and curriculums a request may touch
 * must belong to the caller's organisation (its sub-organisations).
 *
 * Ownership:
 *   course      courses.sub_organizationId
 *   module      modules -> course.sub_organizationId
 *   curriculum  curriculums.sub_organizationId
 *
 * The database client is passed in, so unit tests can check the rules
 * directly. A record of another organisation answers "not found", the same
 * as one that does not exist.
 */

import { NotFoundError, ValidationError } from '../errors/index.js';
import { toId } from '../calendar/eventLinks.js';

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

function requireIds(subOrganizationIds, label) {
  if (!Array.isArray(subOrganizationIds) || subOrganizationIds.length === 0) {
    throw new NotFoundError(`${label} not found`);
  }
  return subOrganizationIds;
}

/**
 * The caller's own course, or "not found".
 * @param {Object} db
 * @param {number[]} subOrganizationIds
 * @param {number} courseId
 * @returns {Promise<{ id: number }>}
 */
export async function requireCourse(db, subOrganizationIds, courseId) {
  const ids = requireIds(subOrganizationIds, 'Course');
  const course = await db.courses.findFirst({ where: { id: courseId, sub_organizationId: { in: ids } }, select: { id: true } });
  if (!course) throw new NotFoundError('Course not found');
  return course;
}

/**
 * The caller's own module (through its course), or "not found".
 * @param {Object} db
 * @param {number[]} subOrganizationIds
 * @param {number} moduleId
 * @returns {Promise<{ id: number, courseId: number }>}
 */
export async function requireModule(db, subOrganizationIds, moduleId) {
  const ids = requireIds(subOrganizationIds, 'Module');
  const module = await db.modules.findFirst({
    where: { id: moduleId, course: { sub_organizationId: { in: ids } } },
    select: { id: true, courseId: true },
  });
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
 * @param {number[]} subOrganizationIds
 * @param {number} curriculumId
 * @returns {Promise<{ id: number }>}
 */
export async function requireCurriculum(db, subOrganizationIds, curriculumId) {
  const ids = requireIds(subOrganizationIds, 'Curriculum');
  const curriculum = await db.curriculums.findFirst({
    where: { id: curriculumId, sub_organizationId: { in: ids } },
    select: { id: true },
  });
  if (!curriculum) throw new NotFoundError('Curriculum not found');
  return curriculum;
}

/**
 * Every curriculum in the list is the caller's own, or "not found".
 * @param {Object} db
 * @param {number[]} subOrganizationIds
 * @param {number[]} curriculumIds - Without repeats
 */
export async function requireCurriculums(db, subOrganizationIds, curriculumIds) {
  if (curriculumIds.length === 0) return;
  const ids = requireIds(subOrganizationIds, 'Curriculum');
  const found = await db.curriculums.findMany({
    where: { id: { in: curriculumIds }, sub_organizationId: { in: ids } },
    select: { id: true },
  });
  if (found.length !== curriculumIds.length) throw new NotFoundError('Curriculum not found');
}

// ---------- curriculum assignments of a course ----------

/**
 * The caller's curriculums, and those of them the course is in.
 * Links to another organisation's curriculum are not shown.
 */
export async function listCurriculumAssignments(db, subOrganizationIds, courseIdInput) {
  const courseId = readId(courseIdInput, 'course');
  await requireCourse(db, subOrganizationIds, courseId);
  const own = { sub_organizationId: { in: subOrganizationIds } };

  const [availableCurriculums, courseCurriculums] = await Promise.all([
    db.curriculums.findMany({
      where: own,
      select: { id: true, title: true, description: true, _count: { select: { curriculum_courses: true } } },
      orderBy: { title: 'asc' },
    }),
    db.curriculum_courses.findMany({
      where: { courseId, currculum: own },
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
export async function saveCurriculumAssignments(db, subOrganizationIds, courseIdInput, curriculumIdsInput) {
  const courseId = readId(courseIdInput, 'course');
  const curriculumIds = readIdList(curriculumIdsInput, 'curriculum');
  await requireCourse(db, subOrganizationIds, courseId);
  await requireCurriculums(db, subOrganizationIds, curriculumIds);

  await db.$transaction(async (tx) => {
    await tx.curriculum_courses.deleteMany({
      where: { courseId, currculum: { sub_organizationId: { in: subOrganizationIds } } },
    });
    if (curriculumIds.length > 0) {
      await tx.curriculum_courses.createMany({
        data: curriculumIds.map((curriculumId) => ({ curriculumId, courseId })),
      });
    }
  });
}

// ---------- training plans ----------

/**
 * The `where` for training plans the caller may read: the curriculum is the
 * organisation's own, and the project, if any, too.
 * @param {number[]} subOrganizationIds
 * @param {Object} query - { id, curriculumId, projectId } from the request
 * @returns {Object}
 */
export function trainingPlanWhere(subOrganizationIds, { id, curriculumId, projectId } = {}) {
  const own = { sub_organizationId: { in: requireIds(subOrganizationIds, 'Training plan') } };
  const where = {
    curriculum: own,
    OR: [{ projectId: null }, { project: own }],
  };
  if (id !== undefined && id !== '') {
    where.id = readId(id, 'training plan');
  } else if (curriculumId !== undefined && curriculumId !== '') {
    where.curriculumId = readId(curriculumId, 'curriculum');
    if (projectId !== undefined && projectId !== '') {
      where.projectId = readId(projectId, 'project');
    }
  }
  return where;
}

/**
 * What to return with each training plan. Nested courses, modules and
 * support activities are limited to the organisation's own, and the project
 * to its id and title.
 * @param {number[]} subOrganizationIds
 * @returns {Object}
 */
export function trainingPlanInclude(subOrganizationIds) {
  const own = { sub_organizationId: { in: subOrganizationIds } };
  return {
    days: {
      include: {
        modules: {
          where: {
            AND: [
              { OR: [{ moduleId: null }, { module: { course: own } }] },
              { OR: [{ courseId: null }, { course: own }] },
              { OR: [{ supportActivityId: null }, { supportActivity: { curriculum: own } }] },
            ],
          },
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
          where: { course: own },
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
  };
}

// ---------- module updates ----------

/** Module fields a request may change. Never its id, course or dates. */
export const MODULE_UPDATE_FIELDS = [
  'title',
  'summary',
  'content',
  'JSONContent',
  'duration',
  'customDuration',
  'level',
  'moduleStatus',
  'backgroundImg',
  'moduleOrder',
  'published',
];

/**
 * Only the allowed module fields from a request; anything else is dropped.
 * @param {Object} input
 * @returns {Object}
 */
export function pickModuleUpdate(input) {
  const data = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return data;
  for (const key of MODULE_UPDATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined) {
      data[key] = input[key];
    }
  }
  return data;
}

// ---------- training plan changes ----------

/**
 * The caller's own project, or "not found".
 */
export async function requireProject(db, subOrganizationIds, projectId) {
  const ids = requireIds(subOrganizationIds, 'Project');
  const project = await db.projects.findFirst({ where: { id: projectId, sub_organizationId: { in: ids } }, select: { id: true } });
  if (!project) throw new NotFoundError('Project not found');
  return project;
}

/**
 * The caller's own training plan (own curriculum, and own project if any), or "not found".
 */
export async function requireTrainingPlan(db, subOrganizationIds, planId) {
  const where = { ...trainingPlanWhere(subOrganizationIds, {}), id: planId };
  const plan = await db.training_plans.findFirst({ where, select: { id: true, curriculumId: true, projectId: true } });
  if (!plan) throw new NotFoundError('Training plan not found');
  return plan;
}

const optionalId = (value, label) => (value === undefined || value === null || value === '' || value === 0 ? null : readId(value, label));

/**
 * Reads the days of a training plan from a request, with ids read strictly.
 * @param {unknown} days
 * @returns {Object[]} Days with their modules
 */
export function readPlanDays(days) {
  if (days === undefined || days === null) return [];
  if (!Array.isArray(days)) throw new ValidationError('Invalid days');
  return days.map((day) => {
    if (!day || typeof day !== 'object') throw new ValidationError('Invalid day');
    const modules = day.modules === undefined || day.modules === null ? [] : day.modules;
    if (!Array.isArray(modules)) throw new ValidationError('Invalid day modules');
    return {
      dayTitle: day.dayTitle,
      dayDescription: day.dayDescription,
      date: day.date ? new Date(day.date) : null,
      modules: modules.map((module) => {
        if (!module || typeof module !== 'object') throw new ValidationError('Invalid day module');
        return {
          moduleId: optionalId(module.moduleId, 'module'),
          courseId: optionalId(module.courseId, 'course'),
          supportActivityId: optionalId(module.supportActivityId, 'support activity'),
          customTitle: module.title || module.customTitle,
          customDuration: module.duration || module.customDuration,
          activities: module.activities || null,
          learningObjectives: module.learningObjectives || null,
          notes: module.notes,
        };
      }),
    };
  });
}

/**
 * Every module, course and support activity a plan's days point to is the
 * organisation's own, or "not found".
 */
export async function verifyPlanReferences(db, subOrganizationIds, days) {
  const ids = requireIds(subOrganizationIds, 'Training plan');
  const own = { sub_organizationId: { in: ids } };
  const collect = (key) => [...new Set(days.flatMap((day) => day.modules.map((m) => m[key])).filter((id) => id !== null))];
  const moduleIds = collect('moduleId');
  const courseIds = collect('courseId');
  const activityIds = collect('supportActivityId');

  if (moduleIds.length) {
    const found = await db.modules.findMany({ where: { id: { in: moduleIds }, course: own }, select: { id: true } });
    if (found.length !== moduleIds.length) throw new NotFoundError('Module not found');
  }
  if (courseIds.length) {
    const found = await db.courses.findMany({ where: { id: { in: courseIds }, ...own }, select: { id: true } });
    if (found.length !== courseIds.length) throw new NotFoundError('Course not found');
  }
  if (activityIds.length) {
    const found = await db.supportActivities.findMany({ where: { id: { in: activityIds }, curriculum: own }, select: { id: true } });
    if (found.length !== activityIds.length) throw new NotFoundError('Support activity not found');
  }
}

/**
 * Prisma nested create for checked plan days.
 */
export function planDaysCreate(days) {
  return days.map((day, dayIndex) => ({
    dayNumber: dayIndex + 1,
    dayTitle: day.dayTitle,
    dayDescription: day.dayDescription,
    date: day.date,
    modules: {
      create: day.modules.map((module, moduleIndex) => ({ ...module, moduleOrder: moduleIndex + 1 })),
    },
  }));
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
 * @param {number[]} subOrganizationIds
 * @param {number} activityId
 * @returns {Promise<{ id: number, moduleId: number }>}
 */
export async function requireActivity(db, subOrganizationIds, activityId) {
  const ids = requireIds(subOrganizationIds, 'Activity');
  const activity = await db.activities.findFirst({
    where: { id: activityId, module: { course: { sub_organizationId: { in: ids } } } },
    select: { id: true, moduleId: true },
  });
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
