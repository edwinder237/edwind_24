import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import { readSubOrganizationIds, toRecordId } from '../../../lib/prisma/tenancy.js';
import { withVisitingInstructorsReduced } from '../../../lib/projects/visitingInstructors.js';

export default createHandler({
  scope: 'org',

  GET: async (req, res) => {
    const { projectId } = req.query;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: 'Project ID is required'
      });
    }

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Get project instructors
    const projectInstructors = await prisma.project_instructors.findMany({
      where: {
        projectId: project.id
      },
      include: {
        instructor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            bio: true,
            expertise: true,
            instructorType: true,
            status: true,
            profileImage: true,
            qualifications: true,
            hourlyRate: true,
            availability: true,
            sub_organizationId: true
          }
        }
      },
      orderBy: {
        createdAt: 'asc'
      }
    });

    res.status(200).json({
      success: true,
      instructors: withVisitingInstructorsReduced(projectInstructors, readSubOrganizationIds(req.orgContext))
    });
  },

  POST: async (req, res) => {
    const { projectId } = req.query;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: 'Project ID is required'
      });
    }

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Add instructor to project
    const { instructorId, instructorType = 'main' } = req.body;

    if (!instructorId) {
      return res.status(400).json({
        success: false,
        message: 'Instructor ID is required'
      });
    }

    // The instructor must be one of the caller's organization too
    const requestedInstructorId = toRecordId(instructorId);
    const instructor = requestedInstructorId === null ? null : await scopedFindFirst(req.orgContext, 'instructors', {
      where: { id: requestedInstructorId },
      select: { id: true }
    });

    if (!instructor) {
      return res.status(404).json({
        success: false,
        message: 'Instructor not found'
      });
    }

    // Check if instructor already assigned to this project
    const existingAssignment = await prisma.project_instructors.findUnique({
      where: {
        projectId_instructorId: {
          projectId: project.id,
          instructorId: instructor.id
        }
      }
    });

    if (existingAssignment) {
      return res.status(400).json({
        success: false,
        message: 'Instructor is already assigned to this project'
      });
    }

    // Add instructor to project
    const projectInstructor = await prisma.project_instructors.create({
      data: {
        projectId: project.id,
        instructorId: instructor.id,
        instructorType: instructorType
      },
      include: {
        instructor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            bio: true,
            expertise: true,
            instructorType: true,
            status: true,
            profileImage: true,
            qualifications: true,
            hourlyRate: true,
            availability: true,
            sub_organizationId: true
          }
        }
      }
    });

    res.status(201).json({
      success: true,
      message: 'Instructor added to project successfully',
      projectInstructor: withVisitingInstructorsReduced([projectInstructor], readSubOrganizationIds(req.orgContext))[0]
    });
  },

  PUT: async (req, res) => {
    const { projectId } = req.query;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: 'Project ID is required'
      });
    }

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Update instructor type in project
    const { instructorId, instructorType } = req.body;

    if (!instructorId || !instructorType) {
      return res.status(400).json({
        success: false,
        message: 'Instructor ID and instructor type are required'
      });
    }

    const updatedInstructor = await prisma.project_instructors.update({
      where: {
        projectId_instructorId: {
          projectId: project.id,
          instructorId: parseInt(instructorId)
        }
      },
      data: { instructorType },
      include: {
        instructor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            bio: true,
            expertise: true,
            instructorType: true,
            status: true,
            profileImage: true,
            qualifications: true,
            hourlyRate: true,
            availability: true,
            sub_organizationId: true
          }
        }
      }
    });

    res.status(200).json({
      success: true,
      message: 'Instructor type updated successfully',
      projectInstructor: withVisitingInstructorsReduced([updatedInstructor], readSubOrganizationIds(req.orgContext))[0]
    });
  },

  DELETE: async (req, res) => {
    const { projectId } = req.query;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: 'Project ID is required'
      });
    }

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Remove instructor from project
    const { instructorId } = req.body;

    if (!instructorId) {
      return res.status(400).json({
        success: false,
        message: 'Instructor ID is required'
      });
    }

    await prisma.project_instructors.delete({
      where: {
        projectId_instructorId: {
          projectId: project.id,
          instructorId: parseInt(instructorId)
        }
      }
    });

    res.status(200).json({
      success: true,
      message: 'Instructor removed from project successfully'
    });
  }
});
