// third-party

import { createHandler } from '../../../lib/api/createHandler';
import { requireList } from '../../../lib/api/requestFields.js';

// ==============================|| CALENDAR - EVENT DELETE ||============================== //

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { eventId, events } = req.body;
    requireList(events, 'The list of events');

    res.status(200).json(eventId);
  }
});
