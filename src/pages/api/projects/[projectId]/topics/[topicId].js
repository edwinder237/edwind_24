import { createHandler } from '../../../../../lib/api/createHandler';
import { id, optional, text } from '../../../../../lib/api/accepts.js';
import { logFailure } from '../../../../../lib/errors/errorLog.js';
import { textToSave } from '../../../../../lib/api/partialUpdate.js';

/** Asked for with the topic, so that only one of the caller's own topics is found */
const WITH_TOPIC = Object.freeze({ select: { id: true, topic: { select: { id: true } } } });

const query = { projectId: id('The project\'s number'), topicId: id('The topic\'s number') };

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      query,
      body: {
        title: text('The title'),
        description: optional(text('The description')),
        color: optional(text('The color')),
        icon: optional(text('The icon'))
      }
    },
    DELETE: { query }
  },

  PUT: async (req, res) => {
    const { projectId, topicId } = req.query;

    try {
      const { title, description, color, icon } = req.body;

      if (!title.trim()) {
        return res.status(400).json({
          success: false,
          error: 'Topic title is required'
        });
      }

      // Verify project exists
      const project = await req.db.projects.findFirst({ where: { id: projectId }, select: { id: true } });

      if (!project) {
        return res.status(404).json({
          success: false,
          error: 'Project not found'
        });
      }

      // Verify topic exists and is associated with the project
      const projectTopic = await req.db.project_topics.findFirst({ where: { projectId, topicId }, ...WITH_TOPIC });

      if (!projectTopic) {
        return res.status(404).json({
          success: false,
          error: 'Topic not found in this project'
        });
      }

      // Check if another topic of this organization has the same title (excluding current topic)
      const existingTopic = await req.db.topics.findFirst({
        where: {
          title: title.trim().toUpperCase(),
          id: { not: topicId }
        }
      });

      if (existingTopic) {
        return res.status(400).json({
          success: false,
          error: 'A topic with this title already exists'
        });
      }

      // Update the topic
      const updatedTopic = await req.db.topics.update({
        where: { id: projectTopic.topic.id },
        data: {
          title: title.trim().toUpperCase(),
          description: description && textToSave(description.trim()),
          color: color === undefined ? undefined : color?.trim() || '#1976d2',
          icon: icon && textToSave(icon.trim())
        }
      });

      res.status(200).json({
        success: true,
        message: 'Topic updated successfully',
        topic: {
          id: updatedTopic.id,
          title: updatedTopic.title,
          description: updatedTopic.description,
          color: updatedTopic.color,
          icon: updatedTopic.icon
        }
      });
    } catch (error) {
      logFailure('Error updating project topic:', error, req);
      res.status(500).json({
        success: false,
        error: 'Failed to update topic'
      });
    }
  },

  DELETE: async (req, res) => {
    const { projectId, topicId } = req.query;

    try {
      // Verify project exists
      const project = await req.db.projects.findFirst({ where: { id: projectId }, select: { id: true } });

      if (!project) {
        return res.status(404).json({
          success: false,
          error: 'Project not found'
        });
      }

      // Find and verify the project-topic association
      const projectTopic = await req.db.project_topics.findFirst({ where: { projectId, topicId }, ...WITH_TOPIC });

      if (!projectTopic) {
        return res.status(404).json({
          success: false,
          error: 'Topic not found in this project'
        });
      }

      // Remove the topic from the project (delete the association)
      await req.db.project_topics.delete({
        where: { id: projectTopic.id }
      });

      res.status(200).json({
        success: true,
        message: 'Topic removed from project successfully'
      });
    } catch (error) {
      logFailure('Error deleting project topic:', error, req);
      res.status(500).json({
        success: false,
        error: 'Failed to remove topic from project'
      });
    }
  }
});
