import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { readTrainingSummary } from '../../../lib/training/trainingRecords.js';

/** GET /api/training-records/summary: the totals and the groups of a report, over all its records */
export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const summary = await readTrainingSummary(prisma, req.query, req.orgContext.subOrganizationIds);
    res.status(200).json({ success: true, ...summary });
  }
});
