import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import prisma from '../../../lib/prisma';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { projectId } = req.body;

    // The project must be one of the caller's organization; only its enrolments are counted
    const project = await requireProject(req, projectId, { select: { id: true } });
    const count = await prisma.project_participants.count({ where: { projectId: project.id } });

    res.status(200).json({
      message: "Participant successfully added to database ",
      count: count,
    });
  }
});
