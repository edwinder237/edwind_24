import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireGroup } from '../../../lib/api/orgGuards.js';
import { scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import { readSubOrganizationIds, toRecordId } from '../../../lib/prisma/tenancy.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { groupId, curriculumId } = req.body;

    // Validate required fields
    if (!groupId || !curriculumId) {
      return res.status(400).json({ 
        error: 'Missing required fields', 
        details: 'groupId and curriculumId are required'
      });
    }

    // The group must belong to a project of the caller's organization
    const group = await requireGroup(req, groupId, { include: { project: true } });

    // The curriculum must be one of the caller's organization and one of the project's,
    // which is what the screen offers
    const wantedCurriculumId = toRecordId(curriculumId);
    const curriculum = wantedCurriculumId === null
      ? null
      : await scopedFindFirst(req.orgContext, 'curriculums', {
          where: { id: wantedCurriculumId, project_curriculums: { some: { projectId: group.projectId } } }
        });

    if (!curriculum) {
      return res.status(404).json({ error: 'Curriculum not found' });
    }

    // Check if curriculum is already assigned to this group
    const existingAssignment = await prisma.group_curriculums.findUnique({
      where: {
        groupId_curriculumId: {
          groupId: group.id,
          curriculumId: curriculum.id
        }
      }
    });

    if (existingAssignment) {
      return res.status(409).json({ 
        error: 'Curriculum already assigned to group',
        details: 'This curriculum is already assigned to the specified group'
      });
    }

    // Create the group-curriculum assignment
    try {
      const assignment = await prisma.group_curriculums.create({
        data: {
          groupId: group.id,
          curriculumId: curriculum.id,
          assignedBy: req.orgContext.userId,
          isActive: true
        },
        include: {
          group: {
            select: {
              id: true,
              groupName: true,
              chipColor: true,
              projectId: true
            }
          },
          curriculum: {
            select: {
              id: true,
              title: true,
              description: true,
              curriculum_courses: {
                // Only courses of the caller's organization
                where: { course: { sub_organizationId: { in: readSubOrganizationIds(req.orgContext) } } },
                include: {
                  course: {
                    select: {
                      id: true,
                      title: true
                    }
                  }
                }
              }
            }
          }
        }
      });

      res.status(201).json({
        success: true,
        message: 'Curriculum successfully assigned to group',
        assignment: withoutRecorderIds(assignment)
      });
    } catch (error) {
      logFailure('Error assigning curriculum to group:', error, req);

      // Handle Prisma-specific errors
      if (error.code === 'P2002') {
        return res.status(409).json({
          error: 'Duplicate assignment',
          details: 'This curriculum is already assigned to the group'
        });
      }

      res.status(500).json({
        error: "Internal Server Error",
        message: "Failed to assign curriculum to group"
      });
    }
  }
});