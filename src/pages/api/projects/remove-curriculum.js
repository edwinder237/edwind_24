/**
 * ============================================
 * DELETE /api/projects/remove-curriculum
 * ============================================
 *
 * Removes a curriculum from a project and all groups.
 * FIXED: Previously accepted any projectId without validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { body: { projectId: id('The project\'s number'), curriculumId: id('The curriculum\'s number') } } },
  DELETE: async (req, res) => {
    const { projectId, curriculumId } = req.body;

    // Verify project ownership
    const project = await req.db.projects.findUnique({
      where: { id: projectId },
      select: { id: true }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    // From the project and from all of its groups, or from none of them
    await req.db.$transaction(async (tx) => {
      const { count } = await tx.project_curriculums.deleteMany({ where: { projectId, curriculumId } });
      if (count === 0) {
        throw new NotFoundError('Curriculum is not associated with this project');
      }
      await tx.group_curriculums.deleteMany({ where: { curriculumId, group: { projectId } } });
    });

    res.status(200).json({
      success: true,
      message: 'Curriculum removed from project and all groups successfully'
    });
  }
});
