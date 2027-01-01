/**
 * ============================================
 * DELETE /api/curriculums/delete
 * ============================================
 *
 * Deletes a curriculum with org scoping verification.
 * Verifies curriculum belongs to user's organization before deleting.
 */

import prisma from '../../../lib/prisma';
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { ConflictError, NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { body: { id: id('The curriculum\'s number') } } },
  DELETE: async (req, res) => {
    const { orgContext } = req;
    const { id: curriculumId } = req.body;

    // Check if curriculum exists and belongs to org
    const existingCurriculum = await scopedFindUnique(orgContext, 'curriculums', {
      where: { id: curriculumId },
      include: {
        project_curriculums: true,
        supportActivities: true
      }
    });

    if (!existingCurriculum) {
      throw new NotFoundError('Curriculum not found');
    }

    // Prevent deletion if curriculum is used in any projects
    if (existingCurriculum.project_curriculums.length > 0) {
      throw new ConflictError(`Cannot delete curriculum. It is currently used in ${existingCurriculum.project_curriculums.length} project(s). Please remove the curriculum from those projects first.`);
    }

    // Delete related records first (cascade should handle this, but being explicit)
    await prisma.curriculum_courses.deleteMany({
      where: { curriculumId }
    });

    await prisma.supportActivities.deleteMany({
      where: { curriculumId }
    });

    // Delete the curriculum
    await prisma.curriculums.delete({
      where: { id: curriculumId }
    });

    res.status(200).json({
      success: true,
      message: 'Curriculum deleted successfully'
    });
  }
});
