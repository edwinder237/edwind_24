import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { body: { groupId: id('The group\'s number'), curriculumId: id('The curriculum\'s number') } } },
  DELETE: async (req, res) => {
    const { groupId, curriculumId } = req.body;

    const assignment = await req.db.group_curriculums.findFirst({
      where: { groupId, curriculumId },
      select: {
        id: true,
        group: { select: { id: true, groupName: true } },
        curriculum: { select: { id: true, title: true } }
      }
    });
    if (!assignment) throw new NotFoundError('This curriculum isn\'t one of this group');

    await req.db.group_curriculums.delete({ where: { id: assignment.id } });

    res.status(200).json({
      success: true,
      message: 'Curriculum successfully removed from group',
      removedAssignment: {
        groupId: assignment.group.id,
        groupName: assignment.group.groupName,
        curriculumId: assignment.curriculum.id,
        curriculumTitle: assignment.curriculum.title
      }
    });
  }
});
