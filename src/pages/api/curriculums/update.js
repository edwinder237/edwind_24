/**
 * ============================================
 * PUT /api/curriculums/update
 * ============================================
 *
 * Updates a curriculum with org scoping verification.
 * Verifies curriculum belongs to user's organization before updating.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { scopedUpdate } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { textToSave } from '../../../lib/api/partialUpdate.js';

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const { orgContext } = req;
    const { title, description } = req.body;
    const curriculumId = requireId(req.body.id, 'The curriculum\'s number');

    if (typeof title !== 'string' || !title.trim()) {
      throw new ValidationError('The title is missing');
    }

    // Update with org scoping - scopedUpdate verifies ownership first
    const updatedCurriculum = await scopedUpdate(orgContext, 'curriculums',
      { id: curriculumId },
      {
        title: title.trim(),
        description: textToSave(description?.trim()),
        updatedAt: new Date()
      }
    );

    res.status(200).json({
      success: true,
      message: 'Curriculum updated successfully',
      curriculum: updatedCurriculum
    });
  }
});