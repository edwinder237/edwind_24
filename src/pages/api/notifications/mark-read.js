import { createHandler } from '../../../lib/api/createHandler';
import { id, optional, yesNo } from '../../../lib/api/accepts.js';

export default createHandler({
  accepts: {
    PATCH: { body: { id: optional(id('The notification\'s number')), all: optional(yesNo('All of them')) } },
  },
  PATCH: async (req, res) => {
    const { id: one, all } = req.body;

    if (all) {
      await req.db.notifications.updateMany({
        where: { isRead: false },
        data: { isRead: true, readAt: new Date() },
      });
    } else if (one) {
      await req.db.notifications.update({
        where: { id: one },
        data: { isRead: true, readAt: new Date() },
      });
    } else {
      return res.status(400).json({ error: 'No notification was chosen' });
    }

    return res.status(200).json({ success: true });
  },
});
