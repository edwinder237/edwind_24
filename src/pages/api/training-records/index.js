import { createHandler } from '../../../lib/api/createHandler';
import { readTrainingRecords, REPORT_FILTERS, REPORT_PAGE } from '../../../lib/training/trainingRecords.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { ...REPORT_FILTERS, ...REPORT_PAGE } } },
  GET: async (req, res) => {
    const records = await readTrainingRecords(req.db, req.query, req.orgContext.subOrganizationIds);
    res.status(200).json({ success: true, ...records });
  }
});
