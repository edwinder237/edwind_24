import { clearProgressCacheForProject } from '../../../utils/progressCache';
import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number') } } },
  POST: async (req, res) => {
    const project = await req.db.projects.findFirst({ where: { id: req.body.projectId }, select: { id: true } });
    if (!project) throw new NotFoundError('Project not found');

    clearProgressCacheForProject(project.id);

    res.status(200).json({
      success: true,
      message: 'Progress cache cleared successfully'
    });
  }
});
