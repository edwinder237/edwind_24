import {
  scopedFindUnique,
  scopedFindFirst,
  scopedUpdate
} from '../../../lib/prisma/scopedQueries.js';
import { LONG, STAYS, id as numberOf, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';

const TOPIC = { id: numberOf('The topic\'s number') };

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: TOPIC },
    PUT: {
      query: TOPIC,
      body: {
        title: text('The title'),
        description: optional(text('The description', { max: LONG })),
        color: optional(text('The colour')),
        icon: optional(text('The icon')),
        isActive: optional(yesNo('Active'), { empty: STAYS }),
      },
    },
    DELETE: { query: TOPIC },
  },
  GET: async (req, res) => {
    const { orgContext, query } = req;
    const { id: topicId } = query;

    // Find topic with organization scoping
    const topic = await scopedFindUnique(orgContext, 'topics', {
      where: { id: topicId },
      include: {
        course_topics: {
          select: {
            id: true,
            course: {
              select: {
                id: true,
                title: true,
                courseStatus: true
              }
            }
          }
        },
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    if (!topic) {
      throw new NotFoundError('Topic not found');
    }

    const topicWithDetails = {
      id: topic.id,
      title: topic.title,
      description: topic.description,
      color: topic.color,
      icon: topic.icon,
      isActive: topic.isActive,
      usageCount: topic.course_topics.length,
      courses: topic.course_topics.map(ct => ct.course),
      organization: topic.sub_organization.title,
      sub_organizationId: topic.sub_organizationId,
      createdAt: topic.createdAt,
      updatedAt: topic.updatedAt,
      createdBy: topic.createdBy
    };

    return res.status(200).json(topicWithDetails);
  },
  PUT: async (req, res) => {
    const { orgContext, query } = req;
    const { id: topicId } = query;
    const { title, description, color, icon, isActive } = req.body;

    if (!title.trim()) throw new ValidationError('The title is missing');

    // Verify topic exists and belongs to user's organization
    const existingTopic = await scopedFindUnique(orgContext, 'topics', {
      where: { id: topicId },
      include: {
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    if (!existingTopic) {
      throw new NotFoundError('Topic not found');
    }

    // Check if another topic of the same sub-organization has this title (in AND: next to it, the scope would take its place)
    const duplicateTopic = await scopedFindFirst(orgContext, 'topics', {
      where: { AND: [{ title: title.trim(), sub_organizationId: existingTopic.sub_organizationId, NOT: { id: topicId } }] }
    });

    if (duplicateTopic) {
      return res.status(409).json({
        error: duplicateTopic.isActive
          ? 'Topic with this title already exists in your organization'
          : 'A deleted topic has this title. Use another one, or add a topic with this title to get it back.'
      });
    }

    // Update topic using scoped update
    const updatedTopic = await scopedUpdate(orgContext, 'topics', { id: topicId }, {
      title: title.trim(),
      description: description && (description.trim() || null),
      color,
      icon,
      isActive,
      updatedBy: orgContext.userId
    });

    // Fetch the updated topic with relations
    const topicWithRelations = await scopedFindUnique(orgContext, 'topics', {
      where: { id: updatedTopic.id },
      include: {
        sub_organization: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    return res.status(200).json({
      id: topicWithRelations.id,
      title: topicWithRelations.title,
      description: topicWithRelations.description,
      color: topicWithRelations.color,
      icon: topicWithRelations.icon,
      isActive: topicWithRelations.isActive,
      organization: topicWithRelations.sub_organization.title,
      sub_organizationId: topicWithRelations.sub_organizationId,
      createdAt: topicWithRelations.createdAt,
      updatedAt: topicWithRelations.updatedAt,
      createdBy: topicWithRelations.createdBy,
      updatedBy: topicWithRelations.updatedBy
    });
  },
  DELETE: async (req, res) => {
    const { orgContext, query } = req;
    const { id: topicId } = query;

    // Verify topic exists and belongs to user's organization
    const existingTopic = await scopedFindUnique(orgContext, 'topics', {
      where: { id: topicId },
      include: {
        course_topics: true
      }
    });

    if (!existingTopic) {
      throw new NotFoundError('Topic not found');
    }

    // Check if topic is being used by courses
    const usageCount = existingTopic.course_topics.length;
    if (usageCount > 0) {
      return res.status(409).json({
        error: `Cannot delete topic. It is currently used by ${usageCount} course(s).`,
        usageCount: usageCount
      });
    }

    // Soft delete - set isActive to false instead of hard delete
    await scopedUpdate(orgContext, 'topics', { id: topicId }, {
      isActive: false,
      updatedBy: orgContext.userId
    });

    return res.status(200).json({ message: 'Topic deleted successfully' });
  }
});
