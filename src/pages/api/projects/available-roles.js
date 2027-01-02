import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { requireProject } from '../../../lib/api/orgGuards.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { projectId: id('The project\'s number') } } },
  GET: async (req, res) => {
    const { projectId } = req.query;

    // The project must be one of the caller's organization
    const project = await requireProject(req, projectId, { select: { sub_organizationId: true } });

    // Fetch all active roles of the sub-organization that the project is in
    const availableRoles = await req.db.sub_organization_participant_role.findMany({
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
