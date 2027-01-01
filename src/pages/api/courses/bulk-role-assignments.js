import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { ownContent, withOwn } from '../../../lib/prisma/tenancy.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { STAYS, id, listOf, oneOf, optional, recordOf, yesNo } from '../../../lib/api/accepts.js';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';
import {
  requireOwnRecord,
  ownCourseSubOrganization,
  ownModuleSubOrganization,
  requireActiveRoleOf,
} from '../../../lib/learning/ownRecords';

const ASSIGNMENT_TABLE = { course: 'course_participant_roles', module: 'module_participant_roles' };

function refuseRepeat(seen, key) {
  if (seen.has(key)) throw new ValidationError('Each change may appear only once');
  seen.add(key);
}

/**
 * Checks every operation before any runs: what its type needs, an own course or
 * module, an active role of the same sub-organisation, and an own assignment.
 */
async function readOperations(db, subOrganizationIds, operations) {
  const checked = [];
  const seen = new Set();
  for (const operation of operations) {
    const { type, entityType, entityId, roleId, assignmentId, isRequired } = operation;
    if (type === 'CREATE' ? !entityId || !roleId : !assignmentId) throw new ValidationError('Invalid operation');
    if (type === 'CREATE') {
      const subOrganizationId = entityType === 'course'
        ? await ownCourseSubOrganization(db, subOrganizationIds, entityId)
        : await ownModuleSubOrganization(db, subOrganizationIds, entityId);
      await requireActiveRoleOf(db, subOrganizationId, roleId);
      refuseRepeat(seen, `${type}:${entityType}:${entityId}:${roleId}`);
      checked.push({ operation, type, entityType, entityId, roleId, isRequired });
    } else {
      await requireOwnRecord(db, ASSIGNMENT_TABLE[entityType], subOrganizationIds, assignmentId, 'Role assignment');
      // One change per assignment in a list
      refuseRepeat(seen, `assignment:${entityType}:${assignmentId}`);
      checked.push({ operation, type, entityType, assignmentId, isRequired });
    }
  }
  return checked;
}

const operation = recordOf('an operation', {
  type: oneOf('its type', ['CREATE', 'UPDATE', 'DELETE']),
  entityType: oneOf('its place', Object.keys(ASSIGNMENT_TABLE)),
  entityId: optional(id('the number of its course or module')),
  roleId: optional(id('its role\'s number')),
  assignmentId: optional(id('its assignment\'s number')),
  isRequired: optional(yesNo('required'), { empty: STAYS }),
});

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { courseId: id('The course\'s number') } },
    POST: { body: { operations: listOf('The list of operations', operation, { max: 500 }) } },
  },
  GET: async (req, res) => {
    // Get ALL role assignments for a course and its modules in one efficient query
    const { courseId } = req.query;

    // Get course info with its modules in one query: the organisation's own course only
    const ownIds = subOrgIdsOf(req.orgContext);
    const courseWithModules = ownIds.length === 0 ? null : await prisma.courses.findFirst({
      where: { id: courseId, sub_organizationId: { in: ownIds } },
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

    if (!courseWithModules) {
      return res.status(404).json({ error: 'Course not found' });
    }

    // Get all module IDs for batch querying
    const moduleIds = courseWithModules.modules.map(m => m.id);

    // Batch query: Get course assignments, all module assignments, and available roles in parallel
    const [courseAssignments, moduleAssignments, availableRoles] = await Promise.all([
      // Course role assignments
      prisma.course_participant_roles.findMany({
        where: {
          courseId,
          role: ownContent(ownIds)
        },
        include: {
          role: true
        },
        orderBy: {
          role: {
            title: 'asc'
          }
        }
      }),

      // ALL module role assignments in one query
      moduleIds.length > 0 ? prisma.module_participant_roles.findMany({
        where: {
          moduleId: {
            in: moduleIds
          },
          role: ownContent(ownIds)
        },
        include: {
          role: true,
          module: {
            select: {
              id: true,
              title: true
            }
          }
        },
        orderBy: [
          {
            moduleId: 'asc'
          },
          {
            role: {
              title: 'asc'
            }
          }
        ]
      }) : [],

      // Available roles for the organization
      prisma.sub_organization_participant_role.findMany({
        where: {
          sub_organizationId: courseWithModules.sub_organizationId,
          isActive: true
        },
        orderBy: {
          title: 'asc'
        }
      })
    ]);

    // Group module assignments by moduleId for easier consumption
    const moduleAssignmentsByModule = {};
    moduleAssignments.forEach(assignment => {
      if (!moduleAssignmentsByModule[assignment.moduleId]) {
        moduleAssignmentsByModule[assignment.moduleId] = [];
      }
      moduleAssignmentsByModule[assignment.moduleId].push(assignment);
    });

    return res.status(200).json({
      course: {
        id: courseWithModules.id,
        assignments: courseAssignments
      },
      modules: courseWithModules.modules.map(module => ({
        id: module.id,
        title: module.title,
        moduleOrder: module.moduleOrder,
        assignments: moduleAssignmentsByModule[module.id] || []
      })),
      availableRoles,
      totalQueries: 3, // Only 3 database queries instead of 1 + N where N = number of modules
      optimizationNote: 'This endpoint replaces multiple individual calls with bulk data fetching'
    });
  },

  POST: async (req, res) => {
    // Bulk update multiple assignments at once
    const { operations } = req.body;

    // All or nothing: every operation is checked before any runs
    const ownIds = subOrgIdsOf(req.orgContext);
    const checkedOperations = await readOperations(prisma, ownIds, operations);
    const userId = req.orgContext.userId;

    const results = [];

    // All operations in one transaction: if one fails, none is kept and the
    // request fails
    await prisma.$transaction(async (tx) => {
      for (const { operation, type, entityType, entityId, roleId, assignmentId, isRequired } of checkedOperations) {

        switch (type) {
          case 'CREATE':
            if (entityType === 'course') {
              const newAssignment = await tx.course_participant_roles.create({
                data: {
                  courseId: entityId,
                  roleId,
                  isRequired: isRequired ?? true,
                  createdBy: userId
                },
                include: { role: true }
              });
              results.push({ operation, result: newAssignment });
            } else if (entityType === 'module') {
              const newAssignment = await tx.module_participant_roles.create({
                data: {
                  moduleId: entityId,
                  roleId,
                  isRequired: isRequired ?? true,
                  createdBy: userId
                },
                include: { role: true }
              });
              results.push({ operation, result: newAssignment });
            }
            break;

          case 'UPDATE':
            if (entityType === 'course') {
              const updated = await tx.course_participant_roles.update({
                where: { id: assignmentId },
                data: {
                  isRequired,
                  updatedBy: userId
                },
                include: { role: true }
              });
              results.push({ operation, result: withOwn(updated, ['role'], ownIds) });
            } else if (entityType === 'module') {
              const updated = await tx.module_participant_roles.update({
                where: { id: assignmentId },
                data: {
                  isRequired,
                  updatedBy: userId
                },
                include: { role: true }
              });
              results.push({ operation, result: withOwn(updated, ['role'], ownIds) });
            }
            break;

          case 'DELETE':
            if (entityType === 'course') {
              await tx.course_participant_roles.delete({
                where: { id: assignmentId }
              });
              results.push({ operation, result: { deleted: true } });
            } else if (entityType === 'module') {
              await tx.module_participant_roles.delete({
                where: { id: assignmentId }
              });
              results.push({ operation, result: { deleted: true } });
            }
            break;
        }
      }
    });

    return res.status(200).json({
      message: 'Bulk operations completed',
      results,
      totalOperations: operations.length
    });
  }
});
