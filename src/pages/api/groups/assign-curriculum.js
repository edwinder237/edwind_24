import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { groupId: id('The group\'s number'), curriculumId: id('The curriculum\'s number') } } },
  POST: async (req, res) => {
    const { groupId, curriculumId } = req.body;

    const group = await req.db.groups.findFirst({ where: { id: groupId }, select: { projectId: true } });
    if (!group) throw new NotFoundError('Group not found');

    // One of the project's curriculums, which is what the screen offers
    const curriculum = await req.db.curriculums.findFirst({
      where: { id: curriculumId, project_curriculums: { some: { projectId: group.projectId } } },
      select: { id: true }
    });
    if (!curriculum) throw new NotFoundError('Curriculum not found');

    try {
      const assignment = await req.db.group_curriculums.create({
        data: { groupId, curriculumId, assignedBy: req.orgContext.userId, isActive: true },
        include: {
          group: { select: { id: true, groupName: true, chipColor: true, projectId: true } },
          curriculum: {
            select: {
              id: true,
              title: true,
              description: true,
              curriculum_courses: { include: { course: { select: { id: true, title: true } } } }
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
      if (error.code !== 'P2002') throw error;
      return res.status(409).json({
        error: 'Curriculum already assigned to group',
        details: 'This curriculum is already assigned to the specified group'
      });
    }
  }
});
