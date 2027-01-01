import { LONG, STAYS, id as numberOf, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';

const TOPIC = { id: numberOf('The topic\'s number') };
const SUB_ORGANIZATION = { sub_organization: { select: { id: true, title: true } } };

/**
 * In how many courses a topic is. By the link and not through req.db, which counts the own courses only: then a topic
 * could be deleted that another organization's course uses. Nothing is deleted underneath a course, whoever's
 */
const countCourses = (req, topicId) => req.db.$raw.course_topics.count({ where: { topicId } });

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
    const { id: topicId } = req.query;

    const topic = await req.db.topics.findUnique({
      where: { id: topicId },
      include: {
        course_topics: { select: { course: { select: { id: true, title: true, courseStatus: true } } } },
        ...SUB_ORGANIZATION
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
      usageCount: await countCourses(req, topicId),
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

    const existingTopic = await req.db.topics.findUnique({ where: { id: topicId }, select: { sub_organizationId: true } });

    if (!existingTopic) {
      throw new NotFoundError('Topic not found');
    }

    // Check if another topic of the same sub-organization has this title
    const duplicateTopic = await req.db.topics.findFirst({
      where: { title: title.trim(), sub_organizationId: existingTopic.sub_organizationId, NOT: { id: topicId } }
    });

    if (duplicateTopic) {
      return res.status(409).json({
        error: duplicateTopic.isActive
          ? 'Topic with this title already exists in your organization'
          : 'A deleted topic has this title. Use another one, or add a topic with this title to get it back.'
      });
    }

    const topic = await req.db.topics.update({
      where: { id: topicId },
      data: {
        title: title.trim(),
        description: description && (description.trim() || null),
        color,
        icon,
        isActive,
        updatedBy: orgContext.userId
      },
      include: SUB_ORGANIZATION
    });

    return res.status(200).json({
      id: topic.id,
      title: topic.title,
      description: topic.description,
      color: topic.color,
      icon: topic.icon,
      isActive: topic.isActive,
      organization: topic.sub_organization.title,
      sub_organizationId: topic.sub_organizationId,
      createdAt: topic.createdAt,
      updatedAt: topic.updatedAt,
      createdBy: topic.createdBy,
      updatedBy: topic.updatedBy
    });
  },
  DELETE: async (req, res) => {
    const { orgContext, query } = req;
    const { id: topicId } = query;

    const existingTopic = await req.db.topics.findUnique({ where: { id: topicId }, select: { id: true } });

    if (!existingTopic) {
      throw new NotFoundError('Topic not found');
    }

    // Check if topic is being used by courses
    const usageCount = await countCourses(req, topicId);
    if (usageCount > 0) {
      return res.status(409).json({
        error: `Cannot delete topic. It is currently used by ${usageCount} course(s).`,
        usageCount: usageCount
      });
    }

    // Soft delete - set isActive to false instead of hard delete
    await req.db.topics.update({
      where: { id: topicId },
      data: { isActive: false, updatedBy: orgContext.userId }
    });

    return res.status(200).json({ message: 'Topic deleted successfully' });
  }
});
