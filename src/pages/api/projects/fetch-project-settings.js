import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import prisma from "../../../lib/prisma";

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { projectId } = req.query;

    if (!projectId) {
      return res.status(400).json({
        error: 'Missing required parameter',
        details: 'projectId is required'
      });
    }

    // The project must be one of the caller's organization
    const { id: verifiedProjectId } = await requireProject(req, projectId, { select: { id: true } });

    // Check if project exists
    const project = await prisma.projects.findUnique({
      where: { id: verifiedProjectId },
      select: { id: true, title: true }
    });

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Fetch project settings
    let projectSettings = await prisma.project_settings.findUnique({
      where: { projectId: verifiedProjectId }
    });

    // If no settings exist, create default ones
    if (!projectSettings) {
      projectSettings = await prisma.project_settings.create({
        data: {
          projectId: verifiedProjectId,
          startOfDayTime: '09:00',
          endOfDayTime: '17:00',
          lunchTime: '12:00-13:00',
          timezone: 'UTC',
          workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
          createdBy: 'system'
        }
      });
    }

    res.status(200).json({
      success: true,
      project: {
        id: project.id,
        title: project.title
      },
      settings: projectSettings
    });
  }
});
