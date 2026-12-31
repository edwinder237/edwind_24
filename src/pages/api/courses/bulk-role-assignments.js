import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { ownContent, ownOrNull } from '../../../lib/prisma/tenancy.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import {
  requireOwnRecord,
  ownCourseSubOrganization,
  ownModuleSubOrganization,
  requireActiveRoleOf,
} from '../../../lib/learning/ownRecords';

/** Most operations one request may send. */
const MAX_OPERATIONS = 500;

const ASSIGNMENT_TABLE = { course: 'course_participant_roles', module: 'module_participant_roles' };

function refuseRepeat(seen, key) {
  if (seen.has(key)) throw new ValidationError('Each change may appear only once');
  seen.add(key);
}

/**
 * Checks every operation before any runs: known type and entity, strict ids,
 * an own course or module, an active role of the same sub-organisation, and
 * an own assignment. Returns the operations with their ids read.
 */
async function readOperations(db, subOrganizationIds, operations) {
  if (operations.length > MAX_OPERATIONS) {
    throw new ValidationError(`At most ${MAX_OPERATIONS} operations at a time`);
  }
  const checked = [];
  const seen = new Set();
  for (const operation of operations) {
    const { type, entityType, entityId, roleId, assignmentId, isRequired } = operation || {};
    if (!ASSIGNMENT_TABLE[entityType] || !['CREATE', 'UPDATE', 'DELETE'].includes(type)) {
      throw new ValidationError('Invalid operation');
    }
    if (type === 'CREATE') {
      const id = readId(entityId, entityType);
      const parsedRoleId = readId(roleId, 'role');
      const subOrganizationId = entityType === 'course'
        ? await ownCourseSubOrganization(db, subOrganizationIds, id)
        : await ownModuleSubOrganization(db, subOrganizationIds, id);
      await requireActiveRoleOf(db, subOrganizationId, parsedRoleId);
      refuseRepeat(seen, `${type}:${entityType}:${id}:${parsedRoleId}`);
      checked.push({ operation, type, entityType, entityId: id, roleId: parsedRoleId, isRequired });
    } else {
      const id = readId(assignmentId, 'assignment');
      await requireOwnRecord(db, ASSIGNMENT_TABLE[entityType], subOrganizationIds, id, 'Role assignment');
      // One change per assignment in a list
      refuseRepeat(seen, `assignment:${entityType}:${id}`);
      checked.push({ operation, type, entityType, assignmentId: id, isRequired });
    }
  }
  return checked;
}

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    // Get ALL role assignments for a course and its modules in one efficient query
    const { courseId } = req.query;

    if (!courseId) {
      return res.status(400).json({ error: 'Course ID is required' });
    }

    // Get course info with its modules in one query: the organisation's own course only
    const parsedCourseId = readId(courseId, 'course');
    const ownIds = subOrgIdsOf(req.orgContext);
    const courseWithModules = ownIds.length === 0 ? null : await prisma.courses.findFirst({
      where: { id: parsedCourseId, sub_organizationId: { in: ownIds } },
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
          courseId: parsedCourseId,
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
    const { operations } = req.body || {};

    if (!operations || !Array.isArray(operations)) {
      return res.status(400).json({ error: 'Operations array is required' });
    }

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
                  isRequired: typeof isRequired === 'boolean' ? isRequired : undefined,
                  updatedBy: userId
                },
                include: { role: true }
              });
              results.push({ operation, result: { ...updated, role: ownOrNull(updated.role, ownIds) } });
            } else if (entityType === 'module') {
              const updated = await tx.module_participant_roles.update({
                where: { id: assignmentId },
                data: {
                  isRequired: typeof isRequired === 'boolean' ? isRequired : undefined,
                  updatedBy: userId
                },
                include: { role: true }
              });
              results.push({ operation, result: { ...updated, role: ownOrNull(updated.role, ownIds) } });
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
