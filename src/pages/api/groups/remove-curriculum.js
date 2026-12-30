import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { requireGroup } from '../../../lib/api/orgGuards.js';
import { scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import { toRecordId } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  DELETE: async (req, res) => {
    const { groupId, curriculumId } = req.body;

    // Validate required fields
    if (!groupId || !curriculumId) {
      return res.status(400).json({ 
        error: 'Missing required fields', 
        details: 'groupId and curriculumId are required'
      });
    }

    // The group must belong to a project of the caller's organization
    const group = await requireGroup(req, groupId, { select: { id: true } });

    // The curriculum must be one of the caller's organization
    const wantedCurriculumId = toRecordId(curriculumId);
    const curriculum = wantedCurriculumId === null
      ? null
      : await scopedFindFirst(req.orgContext, 'curriculums', { where: { id: wantedCurriculumId } });

    if (!curriculum) {
      return res.status(404).json({ error: 'Curriculum not found' });
    }

    // Check if the assignment exists
    const existingAssignment = await prisma.group_curriculums.findUnique({
      where: {
        groupId_curriculumId: {
          groupId: group.id,
          curriculumId: curriculum.id
        }
      },
      include: {
        group: {
          select: {
            id: true,
            groupName: true,
            projectId: true
          }
        },
        curriculum: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    if (!existingAssignment) {
      return res.status(404).json({ 
        error: 'Assignment not found',
        details: 'This curriculum is not assigned to the specified group'
      });
    }

    // Remove the assignment
    await prisma.group_curriculums.delete({
      where: {
        groupId_curriculumId: {
          groupId: group.id,
          curriculumId: curriculum.id
        }
      }
    });

    res.status(200).json({
      success: true,
      message: 'Curriculum successfully removed from group',
      removedAssignment: {
        groupId: existingAssignment.group.id,
        groupName: existingAssignment.group.groupName,
        curriculumId: existingAssignment.curriculum.id,
        curriculumTitle: existingAssignment.curriculum.title
      }
    });
  }
});