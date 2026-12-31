/**
 * ============================================
 * DELETE /api/projects/remove-curriculum
 * ============================================
 *
 * Removes a curriculum from a project and all groups.
 * FIXED: Previously accepted any projectId without validation.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  DELETE: async (req, res) => {
    const { orgContext } = req;

    try {
    const projectId = requireId(req.body.projectId, 'The project\'s number');
    const curriculumId = requireId(req.body.curriculumId, 'The curriculum\'s number');

    // Verify project ownership
    const project = await scopedFindUnique(orgContext, 'projects', {
      where: { id: projectId }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    // Use a transaction for atomicity and better performance
    const result = await prisma.$transaction(async (tx) => {
      // Check if the relationship exists and delete it in one query
      const deletedRelation = await tx.project_curriculums.deleteMany({
        where: {
          projectId,
          curriculumId
        }
      });

      if (deletedRelation.count === 0) {
        throw new NotFoundError('Curriculum is not associated with this project');
      }

      // Remove the curriculum from all groups in this project (single optimized query)
      await tx.group_curriculums.deleteMany({
        where: {
          curriculumId,
          group: {
            projectId
          }
        }
      });

      return deletedRelation;
    });

    if (!result || result.count === 0) {
      return res.status(404).json({ 
        success: false, 
        message: 'Curriculum is not associated with this project' 
      });
    }

    res.status(200).json({
      success: true,
      message: 'Curriculum removed from project and all groups successfully'
    });

    } catch (error) {
      logFailure('Error removing curriculum from project:', error, req);
      throw error;
    }
  }
});