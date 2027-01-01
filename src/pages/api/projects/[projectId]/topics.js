import prisma from "../../../../lib/prisma";
import { createHandler } from '../../../../lib/api/createHandler';
import { id } from '../../../../lib/api/accepts.js';
import { scopedFindFirst } from '../../../../lib/prisma/scopedQueries.js';
import { readSubOrganizationIds } from '../../../../lib/prisma/tenancy.js';
import { logFailure } from '../../../../lib/errors/errorLog.js';

const query = { projectId: id('The project\'s number') };

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query },
    POST: { query, body: { topicId: id('The topic\'s number') } }
  },

  GET: async (req, res) => {
    const { projectId } = req.query;

    try {
      // Verify project exists
      const project = await scopedFindFirst(req.orgContext, 'projects', {
        where: { id: projectId }
      });

      if (!project) {
        return res.status(404).json({
          success: false,
          error: 'Project not found'
        });
      }

      // Get project-specific topics
      const projectTopics = await prisma.project_topics.findMany({
        // Only topics of the caller's organization
        where: { projectId, topic: { sub_organizationId: { in: readSubOrganizationIds(req.orgContext) } } },
        include: {
          topic: true
        },
        orderBy: {
          topic: {
            title: 'asc'
          }
        }
      });

      // Transform the data to match the expected format
      const topics = projectTopics.map(pt => ({
        id: pt.topic.id,
        title: pt.topic.title,
        description: pt.topic.description,
        color: pt.topic.color,
        icon: pt.topic.icon,
        projectTopicId: pt.id
      }));

      res.status(200).json(topics);
    } catch (error) {
      logFailure('Error fetching project topics:', error, req);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch project topics'
      });
    }
  },

  POST: async (req, res) => {
    const { projectId } = req.query;

    try {
      const { topicId } = req.body;

      // Verify project exists
      const project = await scopedFindFirst(req.orgContext, 'projects', {
        where: { id: projectId }
      });

      if (!project) {
        return res.status(404).json({
          success: false,
          error: 'Project not found'
        });
      }

      // Verify topic exists and belongs to the same sub_organization
      const topic = await prisma.topics.findFirst({
        where: {
          id: topicId,
          sub_organizationId: project.sub_organizationId
        }
      });

      if (!topic) {
        return res.status(404).json({
          success: false,
          error: 'Topic not found in your organization'
        });
      }

      // Check if this topic is already associated with the project
      const existingProjectTopic = await prisma.project_topics.findFirst({
        where: {
          projectId,
          topicId
        }
      });

      if (existingProjectTopic) {
        return res.status(400).json({
          success: false,
          error: 'Topic is already added to this project'
        });
      }

      // Create project-topic association
      await prisma.project_topics.create({
        data: {
          projectId,
          topicId
        }
      });

      res.status(201).json({
        success: true,
        message: 'Topic added to project successfully',
        topic: {
          id: topic.id,
          title: topic.title,
          description: topic.description,
          color: topic.color,
          icon: topic.icon
        }
      });
    } catch (error) {
      logFailure('Error creating project topic:', error, req);
      res.status(500).json({
        success: false,
        error: 'Failed to add topic to project'
      });
    }
  }
});
