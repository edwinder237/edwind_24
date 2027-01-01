import {
  scopedFindMany,
  scopedFindFirst,
  scopedCreate,
  scopedUpdate
} from '../../../lib/prisma/scopedQueries.js';
import { LONG, id, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrganizationForNew } from '../../../lib/prisma/tenancy.js';
import { ValidationError } from '../../../lib/errors/index.js';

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
    const { orgContext } = req;

    // Fetch topics scoped to user's accessible sub-organizations
    const topics = await scopedFindMany(orgContext, 'topics', {
      where: {
        isActive: true
      },
      include: {
        course_topics: {
          select: {
            id: true
          }
        },
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        }
      },
      orderBy: {
        title: 'asc'
      }
    });

    // Transform data to include usage count
    const topicsWithUsage = topics.map(topic => ({
      id: topic.id,
      title: topic.title,
      description: topic.description,
      color: topic.color,
      icon: topic.icon,
      isActive: topic.isActive,
      usageCount: topic.course_topics.length,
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

    // Check if topic already exists in this sub-organization (in AND: next to it, the scope would take its place)
    const existingTopic = await scopedFindFirst(orgContext, 'topics', {
      where: { AND: [{ title: title.trim(), sub_organizationId: targetSubOrgId }] }
    });

    if (existingTopic?.isActive) {
      return res.status(409).json({ error: 'Topic with this title already exists in your organization' });
    }

    const values = { description: description?.trim() || null, color: color || null, icon: icon || null };

    // A deleted topic keeps its title (a title is there once), so adding it again brings it back
    const newTopic = existingTopic
      ? await scopedUpdate(orgContext, 'topics', { id: existingTopic.id }, { ...values, isActive: true, updatedBy: orgContext.userId })
      : await scopedCreate(orgContext, 'topics', {
          title: title.trim(),
          ...values,
          sub_organizationId: targetSubOrgId,
          createdBy: orgContext.userId
        });

    // Fetch the complete topic with relations
    const topicWithRelations = await scopedFindFirst(orgContext, 'topics', {
      where: { id: newTopic.id },
      include: {
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    return res.status(201).json({
      id: topicWithRelations.id,
      title: topicWithRelations.title,
      description: topicWithRelations.description,
      color: topicWithRelations.color,
      icon: topicWithRelations.icon,
      isActive: topicWithRelations.isActive,
      usageCount: 0,
      organization: topicWithRelations.sub_organization.title,
      sub_organizationId: topicWithRelations.sub_organizationId,
      createdAt: topicWithRelations.createdAt,
      updatedAt: topicWithRelations.updatedAt,
      createdBy: topicWithRelations.createdBy
    });
  }
});
