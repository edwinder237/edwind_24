import { day, id, number, oneOf, optional, STAYS, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { getOrgSubscription } from '../../../lib/features/subscriptionService';
import { hasResourceCapacity, RESOURCES } from '../../../lib/features/featureAccess';

const SORTED_BY = ['createdAt', 'recipientEmail', 'emailType', 'status', 'deliveryStatus', 'subject'];
const MOST_AT_ONCE = 100;

export default createHandler({
  accepts: {
    GET: {
      query: {
        page: optional(number('The page', { min: 1, max: 100_000, whole: true }), { empty: STAYS }),
        pageSize: optional(number('The number on a page', { min: 1, whole: true }), { empty: STAYS }),
        emailType: optional(text('The kind of email')),
        status: optional(text('The status')),
        deliveryStatus: optional(text('The delivery')),
        search: optional(text('The search')),
        projectId: optional(id('The project\'s number')),
        startDate: optional(day('The first day')),
        endDate: optional(day('The last day')),
        sortBy: optional(oneOf('The order', SORTED_BY), { empty: STAYS }),
        sortOrder: optional(oneOf('The direction', ['asc', 'desc']), { empty: STAYS }),
      },
    },
  },
  GET: async (req, res) => {
    const {
      page = 1,
      pageSize = 50,
      emailType,
      status,
      deliveryStatus,
      search,
      projectId,
      startDate,
      endDate,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    // Build where clause
    const where = {};
    if (emailType) where.emailType = emailType;
    if (status) where.status = status;
    if (deliveryStatus) {
      where.deliveryStatus = deliveryStatus === 'pending' ? null : deliveryStatus;
    }
    if (projectId) where.projectId = projectId;
    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = startDate;
      if (endDate) {
        const end = new Date(endDate);
        end.setUTCHours(23, 59, 59, 999);
        where.createdAt.lte = end;
      }
    }
    if (search) {
      where.OR = [
        { recipientEmail: { contains: search, mode: 'insensitive' } },
        { recipientName: { contains: search, mode: 'insensitive' } },
        { subject: { contains: search, mode: 'insensitive' } }
      ];
    }

    const take = Math.min(pageSize, MOST_AT_ONCE);

    // Count sent emails this month from email_logs (matches what the table shows)
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const organizationId = req.orgContext?.organizationId;

    const [emails, total, subscription, sentThisMonth] = await Promise.all([
      req.db.email_logs.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
        skip: (page - 1) * take,
        take
      }),
      req.db.email_logs.count({ where }),
      organizationId ? getOrgSubscription(organizationId) : null,
      req.db.email_logs.count({
        where: { status: 'sent', createdAt: { gte: monthStart } }
      })
    ]);

    // Build email usage info
    let emailUsage = null;
    if (subscription) {
      const capacity = hasResourceCapacity({
        subscription,
        resource: RESOURCES.EMAILS_PER_MONTH,
        currentUsage: sentThisMonth,
        requestedAmount: 0
      });
      emailUsage = {
        used: capacity.current,
        limit: capacity.limit,
        available: capacity.available,
        planName: subscription.plan?.name || subscription.planId
      };
    }

    res.status(200).json({
      // Without the email service's own words
      emails: emails.map(({ errorMessage, ...email }) => email),
      pagination: {
        page,
        pageSize: take,
        total,
        totalPages: Math.ceil(total / take)
      },
      emailUsage
    });
  }
});
