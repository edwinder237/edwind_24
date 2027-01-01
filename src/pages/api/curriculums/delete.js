/**
 * ============================================
 * DELETE /api/curriculums/delete
 * ============================================
 *
 * Deletes a curriculum with org scoping verification.
 * Verifies curriculum belongs to user's organization before deleting.
 */

import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { ConflictError, NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { body: { id: id('The curriculum\'s number') } } },
  DELETE: async (req, res) => {
    const { id: curriculumId } = req.body;

    // Check if curriculum exists and belongs to org
    const curriculum = await req.db.curriculums.findUnique({ where: { id: curriculumId }, select: { id: true } });
    if (!curriculum) {
      throw new NotFoundError('Curriculum not found');
    }

    // Prevent deletion if curriculum is used in any projects. By the link and not through req.db, which counts the own
    // projects only: then another organization's project would lose it. Nothing is deleted underneath a project, whoever's
    const projectCount = await req.db.$raw.project_curriculums.count({ where: { curriculumId } });
    if (projectCount > 0) {
      throw new ConflictError(`Cannot delete curriculum. It is currently used in ${projectCount} project(s). Please remove the curriculum from those projects first.`);
    }

    // With its links to courses and its support activities, all or nothing
    await req.db.$transaction(async (db) => {
      await db.curriculum_courses.deleteMany({ where: { curriculumId } });
      await db.supportActivities.deleteMany({ where: { curriculumId } });
      await db.curriculums.delete({ where: { id: curriculumId } });
    });

    res.status(200).json({
      success: true,
      message: 'Curriculum deleted successfully'
    });
  }
});
