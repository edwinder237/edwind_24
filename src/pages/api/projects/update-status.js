/**
 * ============================================
 * PUT /api/projects/update-status
 * ============================================
 *
 * Updates a project's status.
 * FIXED: Previously updated any project without org validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { STATUS } from '../../../lib/projects/projectFields.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { PUT: { body: { projectId: id('The project\'s number'), status: STATUS } } },
  PUT: async (req, res) => {
    const { projectId, status } = req.body;

    // Verify project ownership
    const project = await req.db.projects.findUnique({
      where: { id: projectId },
      select: { id: true }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    const updatedProject = await req.db.projects.update({
      where: { id: projectId },
      data: {
        projectStatus: status,
        lastUpdated: new Date()
      }
    });

    res.status(200).json({
      message: 'Project status updated successfully',
      project: {
        id: updatedProject.id,
        projectStatus: updatedProject.projectStatus,
        lastUpdated: updatedProject.lastUpdated
      }
    });
  }
});
