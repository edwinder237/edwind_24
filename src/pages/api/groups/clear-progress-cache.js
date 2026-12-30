const { clearProgressCacheForProject } = require('../../../utils/progressCache');
import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { projectId } = req.body;

    if (!projectId) {
      return res.status(400).json({ error: 'Project ID is required' });
    }

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true } });

    // Clear the progress cache for this project
    clearProgressCacheForProject(project.id);

    res.status(200).json({
      success: true,
      message: 'Progress cache cleared successfully'
    });
  }
});