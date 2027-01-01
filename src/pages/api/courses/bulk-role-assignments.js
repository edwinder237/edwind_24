/**
 * The roles of a course and of all its modules, in one request each way.
 *
 * GET ?courseId=…
 *   { course: { id, assignments }, modules: [{ id, title, moduleOrder, assignments }], availableRoles }
 *   An assignment has its id, roleId, isRequired and role.
 *
 * POST { operations: [ … ] }: every change of a screen at once, all of them or none. An operation is one of
 *   { type: 'CREATE', entityType: 'course' | 'module', entityId, roleId, isRequired }   entityId: of the course or module
 *   { type: 'UPDATE', entityType, assignmentId, isRequired }
 *   { type: 'DELETE', entityType, assignmentId }
 *   Answers { results: [{ operation, result }] } in the same order: the assignment with its role, or { deleted: true }
 */
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError, ValidationError } from '../../../lib/errors/index.js';
import { STAYS, id, listOf, oneOf, optional, recordOf, yesNo } from '../../../lib/api/accepts.js';

const WITH_ROLE = { role: true };
const NOT_DELETED = { course: { deletedAt: null } };
/** Where a role can be assigned: the records it is assigned to, and whose sub-organization they are of. Not in a deleted course */
const PLACES = {
  course: {
    table: 'course_participant_roles', key: 'courseId', missing: 'Course not found', there: NOT_DELETED,
    find: (db, ids) => db.courses.findMany({ where: { id: { in: ids } }, select: { id: true, sub_organizationId: true } })
  },
  module: {
    table: 'module_participant_roles', key: 'moduleId', missing: 'Module not found', there: { module: NOT_DELETED },
    find: async (db, ids) => (await db.modules.findMany({ where: { id: { in: ids }, ...NOT_DELETED }, select: { id: true, course: { select: { sub_organizationId: true } } } }))
      .map((module) => ({ id: module.id, sub_organizationId: module.course.sub_organizationId }))
  }
};
const byNumber = (records) => new Map(records.map((record) => [record.id, record]));
const numbers = (operations, field) => [...new Set(operations.map((operation) => operation[field]))];

/** What an operation changes. Two operations of a request can't change the same */
const changed = ({ type, entityType, entityId, roleId, assignmentId }) => (type === 'CREATE' ? `${entityType} ${entityId} ${roleId}` : `${entityType} ${assignmentId}`);

/** Before anything is saved: what a new one needs, an own course or module with an active role of the same sub-organization */
async function requireOwnOperations(db, operations) {
  if (operations.some(({ type, entityId, roleId, assignmentId }) => (type === 'CREATE' ? !entityId || !roleId : !assignmentId))) throw new ValidationError('Invalid operation');
  if (new Set(operations.map(changed)).size !== operations.length) throw new ValidationError('Each change may appear only once');

  const roleIds = numbers(operations.filter(({ type }) => type === 'CREATE'), 'roleId');
  const roles = byNumber(roleIds.length === 0 ? [] : await db.sub_organization_participant_role.findMany({ where: { id: { in: roleIds }, isActive: true }, select: { id: true, sub_organizationId: true } }));
  for (const [entityType, { missing, find }] of Object.entries(PLACES)) {
    const made = operations.filter((operation) => operation.type === 'CREATE' && operation.entityType === entityType);
    const places = byNumber(made.length === 0 ? [] : await find(db, numbers(made, 'entityId')));
    for (const { entityId, roleId } of made) {
      if (!places.has(entityId)) throw new NotFoundError(missing);
      if (roles.get(roleId)?.sub_organizationId !== places.get(entityId).sub_organizationId) throw new NotFoundError('Role not found');
    }
  }
}

/** Saves the operations of one place, and gives each its result. An assignment that isn't the caller's stops them all */
async function save(db, entityType, operations, userId, results) {
  const { table, key, there } = PLACES[entityType];
  const named = (all) => ({ id: { in: numbers(all, 'assignmentId') }, ...there });
  const of = (type) => operations.filter((operation) => operation.type === type);
  const requireAll = ({ count }, all) => { if (count !== all.length) throw new NotFoundError('Role assignment not found'); };

  // What goes, goes first: the same role may come back in the same request
  const removed = of('DELETE');
  if (removed.length > 0) requireAll(await db[table].deleteMany({ where: named(removed) }), removed);
  for (const operation of removed) results.set(operation, { deleted: true });

  const updated = of('UPDATE');
  for (const isRequired of new Set(updated.map((operation) => operation.isRequired))) {
    const same = updated.filter((operation) => operation.isRequired === isRequired);
    requireAll(await db[table].updateMany({ where: named(same), data: { isRequired, updatedBy: userId } }), same);
  }
  const now = byNumber(updated.length === 0 ? [] : await db[table].findMany({ where: named(updated), include: WITH_ROLE }));
  for (const operation of updated) {
    if (!now.has(operation.assignmentId)) throw new NotFoundError('Role assignment not found');
    results.set(operation, now.get(operation.assignmentId));
  }

  const made = of('CREATE');
  if (made.length === 0) return;
  const rows = await db[table].createManyAndReturn({
    data: made.map(({ entityId, roleId, isRequired }) => ({ [key]: entityId, roleId, isRequired: isRequired ?? true, createdBy: userId })),
    include: WITH_ROLE
  });
  const place = new Map(rows.map((row) => [`${row[key]} ${row.roleId}`, row]));
  for (const operation of made) results.set(operation, place.get(`${operation.entityId} ${operation.roleId}`));
}

const operation = recordOf('an operation', {
  type: oneOf('its type', ['CREATE', 'UPDATE', 'DELETE']),
  entityType: oneOf('its place', Object.keys(PLACES)),
  entityId: optional(id('the number of its course or module')),
  roleId: optional(id('its role\'s number')),
  assignmentId: optional(id('its assignment\'s number')),
  isRequired: optional(yesNo('required'), { empty: STAYS }),
});

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { courseId: id('The course\'s number') } },
    // A course of 100 modules with 20 roles each
    POST: { body: { operations: listOf('The list of operations', operation, { max: 2000 }) } },
  },
  GET: async (req, res) => {
    const { courseId } = req.query;
    const course = await req.db.courses.findUnique({
      where: { id: courseId },
      select: {
        id: true,
        sub_organizationId: true,
        modules: {
          select: {
            id: true,
            title: true,
            moduleOrder: true
          },
          orderBy: {
            moduleOrder: 'asc'
          }
        }
      }
    });

    if (!course) {
      return res.status(404).json({ error: 'Course not found' });
    }

    const moduleIds = course.modules.map(({ id }) => id);
    const [courseAssignments, moduleAssignments, availableRoles] = await Promise.all([
      req.db.course_participant_roles.findMany({ where: { courseId }, include: WITH_ROLE, orderBy: { role: { title: 'asc' } } }),
      moduleIds.length > 0 ? req.db.module_participant_roles.findMany({
        where: { moduleId: { in: moduleIds } },
        include: { ...WITH_ROLE, module: { select: { id: true, title: true } } },
        orderBy: { role: { title: 'asc' } }
      }) : [],
      req.db.sub_organization_participant_role.findMany({ where: { sub_organizationId: course.sub_organizationId, isActive: true }, orderBy: { title: 'asc' } })
    ]);

    const ofModule = Map.groupBy(moduleAssignments, ({ moduleId }) => moduleId);
    return res.status(200).json({
      course: { id: course.id, assignments: courseAssignments },
      modules: course.modules.map((module) => ({ ...module, assignments: ofModule.get(module.id) ?? [] })),
      availableRoles
    });
  },

  POST: async (req, res) => {
    const { operations } = req.body;
    await requireOwnOperations(req.db, operations);

    const results = new Map();
    await req.db.$transaction(async (db) => {
      for (const entityType of Object.keys(PLACES)) {
        await save(db, entityType, operations.filter((one) => one.entityType === entityType), req.orgContext.userId, results);
      }
    });

    return res.status(200).json({
      message: 'Bulk operations completed',
      results: operations.map((one) => ({ operation: one, result: results.get(one) })),
      totalOperations: operations.length
    });
  }
});
