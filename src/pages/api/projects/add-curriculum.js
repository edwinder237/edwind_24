/**
 * ============================================
 * POST /api/projects/add-curriculum
 * ============================================
 *
 * Adds a curriculum to a project and syncs with all groups.
 * FIXED: Previously accepted any projectId without validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { CURRICULUM_WITH_ITS_COURSES, withPlacesOnly } from '../../../lib/projects/projectFields.js';
import { NotFoundError, ValidationError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number'), curriculumId: id('The curriculum\'s number') } } },
  POST: async (req, res) => {
    const { projectId, curriculumId } = req.body;

    // Verify project ownership
    const project = await req.db.projects.findUnique({
      where: { id: projectId },
      select: { id: true }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    // Verify curriculum belongs to same organization
    const curriculum = await req.db.curriculums.findUnique({
      where: { id: curriculumId },
      select: { id: true }
    });

    if (!curriculum) {
      throw new NotFoundError('Curriculum not found');
    }

    // Check if curriculum is already assigned to this specific project
    const existingRelation = await req.db.project_curriculums.findUnique({
      where: { projectId_curriculumId: { projectId, curriculumId } },
      select: { id: true }
    });

    if (existingRelation) {
      throw new ValidationError('Curriculum is already added to this project');
    }

    // To the project and to all of its groups, or to none of them
    const projectCurriculum = await req.db.$transaction(async (tx) => {
      const added = await tx.project_curriculums.create({
        data: { projectId, curriculumId },
        include: { curriculum: CURRICULUM_WITH_ITS_COURSES }
      });

      const groups = await tx.groups.findMany({ where: { projectId }, select: { id: true } });
      await tx.group_curriculums.createMany({
        data: groups.map((group) => ({ groupId: group.id, curriculumId, assignedBy: 'system' })),
        skipDuplicates: true
      });
      return { ...added, curriculum: withPlacesOnly(added.curriculum) };
    });

    res.status(201).json({
      success: true,
      message: 'Curriculum added to project and synced with all groups successfully',
      data: projectAnswer(projectCurriculum, readSubOrganizationIds(req.orgContext))
    });
  }
});
