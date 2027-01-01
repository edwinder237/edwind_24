import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { groupId: id('The group\'s number') } } },
  GET: async (req, res) => {
    const { groupId } = req.query;

    const group = await req.db.groups.findFirst({
      where: { id: groupId },
      include: {
        project: {
          select: { id: true, title: true, project_curriculums: { include: { curriculum: true } } }
        }
      }
    });
    if (!group) throw new NotFoundError('Group not found');

    const assigned = await req.db.group_curriculums.findMany({ where: { groupId, isActive: true }, select: { curriculumId: true } });
    const assignedCurriculumIds = assigned.map(({ curriculumId }) => curriculumId);

    // The project's curriculums that this group doesn't have yet
    const availableCurriculums = group.project.project_curriculums
      .filter(pc => !assignedCurriculumIds.includes(pc.curriculum.id))
      .map(pc => ({
        id: pc.curriculum.id,
        title: pc.curriculum.title,
        description: pc.curriculum.description,
        assignedToProject: pc.createdAt
      }));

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
