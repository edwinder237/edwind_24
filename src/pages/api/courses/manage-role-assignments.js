import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { ownContent, withOwn } from '../../../lib/prisma/tenancy.js';
import { STAYS, id, optional, yesNo } from '../../../lib/api/accepts.js';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';
import { requireOwnRecord, ownCourseSubOrganization, requireActiveRoleOf } from '../../../lib/learning/ownRecords';

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { courseId: id('The course\'s number') } },
    POST: { body: { courseId: id('The course\'s number'), roleId: id('The role\'s number'), isRequired: optional(yesNo('Required'), { empty: STAYS }) } },
    PUT: { body: { id: id('The assignment\'s number'), isRequired: optional(yesNo('Required'), { empty: STAYS }) } },
    DELETE: { query: { id: id('The assignment\'s number') } },
  },
  GET: async (req, res) => {
    // Get role assignments for a course
    const { courseId } = req.query;

    // The course must be the organisation's own
    const subOrganizationId = await ownCourseSubOrganization(prisma, subOrgIdsOf(req.orgContext), courseId);

    const assignments = await prisma.course_participant_roles.findMany({
      where: {
        courseId,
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
    const { courseId, roleId, isRequired } = req.body;

    // The course must be the organisation's own, and the role an active one of
    // the same sub-organisation
    const subOrganizationId = await ownCourseSubOrganization(prisma, subOrgIdsOf(req.orgContext), courseId);
    await requireActiveRoleOf(prisma, subOrganizationId, roleId);

    // Check if assignment already exists
    const existing = await prisma.course_participant_roles.findUnique({
      where: {
        courseId_roleId: {
          courseId,
          roleId
        }
      }
    });

    if (existing) {
      return res.status(400).json({ error: 'This role is already assigned to the course' });
    }

    const newAssignment = await prisma.course_participant_roles.create({
      data: {
        courseId,
        roleId,
        isRequired: isRequired ?? true,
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
    const { id: assignmentId, isRequired } = req.body;

    // The assignment must be of one of the organisation's own courses
    await requireOwnRecord(prisma, 'course_participant_roles', subOrgIdsOf(req.orgContext), assignmentId, 'Role assignment');

    const updatedAssignment = await prisma.course_participant_roles.update({
      where: { id: assignmentId },
      data: {
        isRequired,
        updatedBy: req.orgContext.userId
      },
      include: {
        role: true
      }
    });

    return res.status(200).json(withOwn(updatedAssignment, ['role'], subOrgIdsOf(req.orgContext)));
  },

  DELETE: async (req, res) => {
    // Remove role assignment
    const { id: assignmentId } = req.query;

    // The assignment must be of one of the organisation's own courses
    await requireOwnRecord(prisma, 'course_participant_roles', subOrgIdsOf(req.orgContext), assignmentId, 'Role assignment');

    await prisma.course_participant_roles.delete({
      where: { id: assignmentId }
    });

    return res.status(200).json({ message: 'Role assignment removed successfully' });
  }
});
