import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { requireGroup } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { groupId, projectId } = req.query;

    // Validate required fields
    if (!groupId) {
      return res.status(400).json({ 
        error: 'Missing required parameter', 
        details: 'groupId is required'
      });
    }

    // The group must belong to a project of the caller's organization.
    // Of the project's curriculums, only those of the caller's organization are offered.
    const subOrganizationIds = readSubOrganizationIds(req.orgContext);
    const group = await requireGroup(req, groupId, {
      include: {
        project: {
          select: {
            id: true,
            title: true,
            project_curriculums: {
              where: { curriculum: { sub_organizationId: { in: subOrganizationIds } } },
              include: {
                curriculum: true
              }
            }
          }
        }
      }
    });

    // Get all curriculums already assigned to this group
    const assignedCurriculums = await prisma.group_curriculums.findMany({
      where: {
        groupId: group.id,
        isActive: true
      },
      select: {
        curriculumId: true
      }
    });

    const assignedCurriculumIds = assignedCurriculums.map(ac => ac.curriculumId);

    // Get all curriculums that are assigned to the project but not to this specific group
    const projectCurriculums = group.project.project_curriculums || [];
    
    const availableCurriculums = projectCurriculums
      .filter(pc => !assignedCurriculumIds.includes(pc.curriculum.id))
      .map(pc => ({
        id: pc.curriculum.id,
        title: pc.curriculum.title,
        description: pc.curriculum.description,
        assignedToProject: pc.createdAt
      }));

    // Also get additional curriculums that might be available (optional: all curriculums)
    // For now, we'll focus on project-specific curriculums only

    res.status(200).json({
      success: true,
      group: {
        id: group.id,
        groupName: group.groupName,
        project: {
          id: group.project.id,
          title: group.project.title
        }
      },
      availableCurriculums,
      count: availableCurriculums.length,
      assignedCount: assignedCurriculumIds.length
    });
  }
});