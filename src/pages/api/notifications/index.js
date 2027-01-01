import { number, optional, STAYS, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';

const MOST_AT_ONCE = 100;

export default createHandler({
  accepts: {
    GET: {
      query: {
        page: optional(number('The page', { min: 1, max: 100_000, whole: true }), { empty: STAYS }),
        limit: optional(number('The number on a page', { min: 1, whole: true }), { empty: STAYS }),
        unreadOnly: optional(yesNo('Only the unread ones')),
      },
    },
  },
  GET: async (req, res) => {
    const { page = 1, limit = 20, unreadOnly } = req.query;
    const take = Math.min(limit, MOST_AT_ONCE);
    const where = unreadOnly ? { isRead: false } : {};

    const [notifications, total, unreadCount] = await Promise.all([
      req.db.notifications.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take,
        take,
      }),
      req.db.notifications.count({ where }),
      req.db.notifications.count({ where: { isRead: false } }),
    ]);

    return res.status(200).json({ notifications, total, unreadCount });
  },
});
