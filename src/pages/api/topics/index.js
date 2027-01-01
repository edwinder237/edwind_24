import { LONG, id, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrganizationForNew } from '../../../lib/prisma/tenancy.js';
import { ValidationError } from '../../../lib/errors/index.js';

const SUB_ORGANIZATION = { sub_organization: { select: { id: true, title: true } } };

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        title: text('The title'),
        description: optional(text('The description', { max: LONG })),
        color: optional(text('The colour')),
        icon: optional(text('The icon')),
        sub_organizationId: optional(id('The sub-organization\'s number')),
      },
    },
  },
  GET: async (req, res) => {
    const topics = await req.db.topics.findMany({
      where: { isActive: true },
      include: SUB_ORGANIZATION,
      orderBy: { title: 'asc' }
    });

    // In how many courses each one is. By the link and not through req.db, which counts the own courses only: a topic that
    // another organization's course uses can't be deleted ([id].js), so the list says the same number
    const links = await req.db.$raw.course_topics.groupBy({
      by: ['topicId'],
      where: { topicId: { in: topics.map(({ id }) => id) } },
      _count: { _all: true }
    });
    const usage = new Map(links.map(({ topicId, _count }) => [topicId, _count._all]));

    // Transform data to include usage count
    const topicsWithUsage = topics.map(topic => ({
      id: topic.id,
      title: topic.title,
      description: topic.description,
      color: topic.color,
      icon: topic.icon,
      isActive: topic.isActive,
      usageCount: usage.get(topic.id) ?? 0,
      organization: topic.sub_organization.title,
      sub_organizationId: topic.sub_organizationId,
      createdAt: topic.createdAt,
      updatedAt: topic.updatedAt,
      createdBy: topic.createdBy
    }));

    return res.status(200).json(topicsWithUsage);
  },
  POST: async (req, res) => {
    const { orgContext } = req;
    const { title, description, color, icon, sub_organizationId } = req.body;

    if (!title.trim()) throw new ValidationError('The title is missing');

    const targetSubOrgId = sub_organizationId ?? subOrganizationForNew(orgContext);

    // Validate the sub_organizationId belongs to user's organization
    if (!orgContext.subOrganizationIds.includes(targetSubOrgId)) {
      throw new ValidationError('Invalid sub-organization');
    }

    // Check if topic already exists in this sub-organization
    const existingTopic = await req.db.topics.findFirst({
      where: { title: title.trim(), sub_organizationId: targetSubOrgId }
    });

    if (existingTopic?.isActive) {
      return res.status(409).json({ error: 'Topic with this title already exists in your organization' });
    }

    const values = { description: description?.trim() || null, color: color || null, icon: icon || null };

    // A deleted topic keeps its title (a title is there once), so adding it again brings it back
    const topic = existingTopic
      ? await req.db.topics.update({
          where: { id: existingTopic.id },
          data: { ...values, isActive: true, updatedBy: orgContext.userId },
          include: SUB_ORGANIZATION
        })
      : await req.db.topics.create({
          data: { title: title.trim(), ...values, sub_organizationId: targetSubOrgId, createdBy: orgContext.userId },
          include: SUB_ORGANIZATION
        });

    return res.status(201).json({
      id: topic.id,
      title: topic.title,
      description: topic.description,
      color: topic.color,
      icon: topic.icon,
      isActive: topic.isActive,
      usageCount: 0,
      organization: topic.sub_organization.title,
      sub_organizationId: topic.sub_organizationId,
      createdAt: topic.createdAt,
      updatedAt: topic.updatedAt,
      createdBy: topic.createdBy
    });
  }
});
