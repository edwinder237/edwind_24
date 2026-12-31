import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { ownContent, ownOrNull } from '../../../lib/prisma/tenancy.js';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import { requireOwnRecord, ownCourseSubOrganization, requireActiveRoleOf } from '../../../lib/learning/ownRecords';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    // Get role assignments for a course
    const { courseId } = req.query;

    if (!courseId) {
      return res.status(400).json({ error: 'Course ID is required' });
    }

    // The course must be the organisation's own
    const parsedCourseId = readId(courseId, 'course');
    const subOrganizationId = await ownCourseSubOrganization(prisma, subOrgIdsOf(req.orgContext), parsedCourseId);

    const assignments = await prisma.course_participant_roles.findMany({
      where: {
        courseId: parsedCourseId,
        role: ownContent(subOrgIdsOf(req.orgContext))
      },
      include: {
        role: true
      },
      orderBy: {
        role: {
          title: 'asc'
        }
      }
    });

    const availableRoles = await prisma.sub_organization_participant_role.findMany({
      where: {
        sub_organizationId: subOrganizationId,
        isActive: true
      },
      orderBy: {
        title: 'asc'
      }
    });

    return res.status(200).json({
      assignments,
      availableRoles
    });
  },

  POST: async (req, res) => {
    // Add role assignment to a course
    const { courseId: postCourseId, roleId, isRequired = true } = req.body || {};

    if (!postCourseId || !roleId) {
      return res.status(400).json({ error: 'Course ID and Role ID are required' });
    }

    // The course must be the organisation's own, and the role an active one of
    // the same sub-organisation
    const parsedCourseId = readId(postCourseId, 'course');
    const parsedRoleId = readId(roleId, 'role');
    const subOrganizationId = await ownCourseSubOrganization(prisma, subOrgIdsOf(req.orgContext), parsedCourseId);
    await requireActiveRoleOf(prisma, subOrganizationId, parsedRoleId);

    // Check if assignment already exists
    const existing = await prisma.course_participant_roles.findUnique({
      where: {
        courseId_roleId: {
          courseId: parsedCourseId,
          roleId: parsedRoleId
        }
      }
    });

    if (existing) {
      return res.status(400).json({ error: 'This role is already assigned to the course' });
    }

    const newAssignment = await prisma.course_participant_roles.create({
      data: {
        courseId: parsedCourseId,
        roleId: parsedRoleId,
        isRequired: isRequired !== false,
        createdBy: req.orgContext.userId
      },
      include: {
        role: true
      }
    });

    return res.status(201).json(newAssignment);
  },

  PUT: async (req, res) => {
    // Update role assignment
    const { id, isRequired: updateIsRequired } = req.body || {};

    if (!id) {
      return res.status(400).json({ error: 'Assignment ID is required' });
    }

    // The assignment must be of one of the organisation's own courses
    const assignmentId = readId(id, 'assignment');
    await requireOwnRecord(prisma, 'course_participant_roles', subOrgIdsOf(req.orgContext), assignmentId, 'Role assignment');

    const updatedAssignment = await prisma.course_participant_roles.update({
      where: { id: assignmentId },
      data: {
        isRequired: typeof updateIsRequired === 'boolean' ? updateIsRequired : undefined,
        updatedBy: req.orgContext.userId
      },
      include: {
        role: true
      }
    });

    return res.status(200).json({ ...updatedAssignment, role: ownOrNull(updatedAssignment.role, subOrgIdsOf(req.orgContext)) });
  },

  DELETE: async (req, res) => {
    // Remove role assignment
    const { id: deleteId } = req.query;

    if (!deleteId) {
      return res.status(400).json({ error: 'Assignment ID is required' });
    }

    // The assignment must be of one of the organisation's own courses
    const assignmentId = readId(deleteId, 'assignment');
    await requireOwnRecord(prisma, 'course_participant_roles', subOrgIdsOf(req.orgContext), assignmentId, 'Role assignment');

    await prisma.course_participant_roles.delete({
      where: { id: assignmentId }
    });

    return res.status(200).json({ message: 'Role assignment removed successfully' });
  }
});
