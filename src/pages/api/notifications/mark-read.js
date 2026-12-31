import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';

export default createHandler({
  PATCH: async (req, res) => {
    const { id, all } = req.body;

    if (all) {
      await req.db.notifications.updateMany({
        where: { isRead: false },
        data: { isRead: true, readAt: new Date() },
      });
    } else if (id) {
      await req.db.notifications.update({
        where: { id: requireId(id, 'The notification\'s number') },
        data: { isRead: true, readAt: new Date() },
      });
    } else {
      return res.status(400).json({ error: 'Provide id or all: true' });
    }

    return res.status(200).json({ success: true });
  },
});
