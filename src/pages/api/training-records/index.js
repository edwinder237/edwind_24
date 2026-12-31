import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { readTrainingRecords } from '../../../lib/training/trainingRecords.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const records = await readTrainingRecords(prisma, req.query, req.orgContext.subOrganizationIds);
    res.status(200).json({ success: true, ...records });
  }
});
