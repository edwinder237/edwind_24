import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id, optional, text } from '../../../lib/api/accepts.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { withVisitingInstructorsReduced } from '../../../lib/projects/visitingInstructors.js';

const query = { projectId: id('The project\'s number') };
const instructorId = id('The instructor\'s number');

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query },
    POST: { query, body: { instructorId, instructorType: optional(text('What the instructor does here'), { empty: 'main' }) } },
    PUT: { query, body: { instructorId, instructorType: text('What the instructor does here') } },
    DELETE: { query, body: { instructorId } }
  },

  GET: async (req, res) => {
    const { projectId } = req.query;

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

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Add instructor to project
    const { instructorId, instructorType = 'main' } = req.body;

    // The instructor must be one of the caller's organization too
    const instructor = await scopedFindFirst(req.orgContext, 'instructors', {
      where: { id: instructorId },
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

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Update instructor type in project
    const { instructorId, instructorType } = req.body;

    const updatedInstructor = await prisma.project_instructors.update({
      where: {
        projectId_instructorId: {
          projectId: project.id,
          instructorId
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

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Remove instructor from project
    const { instructorId } = req.body;

    await prisma.project_instructors.delete({
      where: {
        projectId_instructorId: {
          projectId: project.id,
          instructorId
        }
      }
    });

    res.status(200).json({
      success: true,
      message: 'Instructor removed from project successfully'
    });
  }
});
