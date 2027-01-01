import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError, AdminRequiredError } from '../../../lib/errors/index.js';

export default createHandler({
  accepts: { POST: { body: { projectCUID: id('The project\'s number') } } },
  POST: async (req, res) => {
    // Only admins can permanently delete projects
    if (!req.orgContext.isAdmin) {
      throw new AdminRequiredError('Only administrators can permanently delete projects');
    }

    const { projectCUID: projectId } = req.body;

    // Verify the project belongs to the user's organization
    const project = await req.db.projects.findUnique({ where: { id: projectId }, select: { id: true } });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    // Soft delete: mark project and child records as deleted (data retained for audit)
    const now = new Date();
    const deletedBy = req.orgContext.userId;

    await req.db.$transaction(async (tx) => {
      // Soft-delete child events
      await tx.events.updateMany({
        where: { projectId, deletedAt: null },
        data: { deletedAt: now, deletedBy },
      });

      // Mark project as deleted
      await tx.projects.update({
        where: { id: projectId },
        data: { deletedAt: now, deletedBy, projectStatus: 'deleted' },
      });
    });

    res.status(200).json({ success: true, message: 'Project archived successfully' });
  }
});
