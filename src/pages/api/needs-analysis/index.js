import { createHandler } from '../../../lib/api/createHandler';
import { LONG, id, listOf, optional, recordOf, text } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

const query = { projectId: id('The project\'s number') };

// A new cause and a new measure start empty: the page adds them like that, and then they are filled in
const NEEDS = {
  problemStatement: optional(text('The problem statement', { max: LONG })),
  rootCauses: optional(listOf('The list of root causes', optional(text('a root cause'), { empty: '' })), { empty: [] }),
  desiredOutcome: optional(text('The desired outcome', { max: LONG })),
  successMetrics: optional(listOf('The list of success metrics', recordOf('a metric', {
    label: optional(text('the label'), { empty: '' }),
    value: optional(text('the value'), { empty: '' }),
    description: optional(text('the description'), { empty: '' })
  })), { empty: [] })
};

async function requireOwnProject(req) {
  const project = await req.db.projects.findFirst({ where: { id: req.query.projectId }, select: { id: true } });
  if (!project) throw new NotFoundError('Project not found');
  return project.id;
}

export default createHandler({
  accepts: { GET: { query }, POST: { query, body: NEEDS } },
  GET: async (req, res) => {
    const projectId = await requireOwnProject(req);

    const read = () => req.db.project_needs_analysis.findFirst({ where: { projectId } });
    let needsAnalysis = await read();
    if (!needsAnalysis) {
      // The first time it gets an empty one. Two who open the project at the same moment make one together
      await req.db.project_needs_analysis.createMany({ data: [{ projectId, createdBy: req.orgContext.userId }], skipDuplicates: true });
      needsAnalysis = await read();
    }

    return res.status(200).json({ success: true, data: needsAnalysis });
  },

  POST: async (req, res) => {
    const projectId = await requireOwnProject(req);

    // What isn't sent stays as it is, or starts as the database says
    const { problemStatement, rootCauses, desiredOutcome, successMetrics } = req.body;
    const needs = { problemStatement, rootCauses, desiredOutcome, successMetrics: successMetrics?.map((metric) => ({ ...metric })) };
    const needsAnalysis = await req.db.project_needs_analysis.upsert({
      where: { projectId },
      update: { ...needs, updatedBy: req.orgContext.userId },
      create: { ...needs, projectId, createdBy: req.orgContext.userId }
    });

    return res.status(200).json({ success: true, data: needsAnalysis, message: 'Needs analysis saved' });
  }
});
