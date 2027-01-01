import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import prisma from "../../../lib/prisma";

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { projectId: id('The project\'s number') } } },
  GET: async (req, res) => {
    const { projectId } = req.query;

    // The project must be one of the caller's organization
    const { id: verifiedProjectId } = await requireProject(req, projectId, { select: { id: true } });

    // Get the project to find the sub_organizationId
    const project = await prisma.projects.findUnique({
      where: { id: verifiedProjectId },
      select: { sub_organizationId: true }
    });

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Fetch all active roles for the organization
    const availableRoles = await prisma.sub_organization_participant_role.findMany({
      where: {
        sub_organizationId: project.sub_organizationId,
        isActive: true
      },
      select: {
        id: true,
        title: true,
        description: true
      },
      orderBy: {
        title: 'asc'
      }
    });

    res.status(200).json({
      success: true,
      roles: availableRoles
    });
  }
});
