/**
 * ============================================
 * PUT /api/curriculums/update
 * ============================================
 *
 * Updates a curriculum with org scoping verification.
 * Verifies curriculum belongs to user's organization before updating.
 */

import { LONG, id, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedUpdate } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: { body: { id: id('The curriculum\'s number'), title: text('The title'), description: optional(text('The description', { max: LONG })) } },
  },
  PUT: async (req, res) => {
    const { orgContext } = req;
    const { id: curriculumId, title, description } = req.body;

    if (!title.trim()) {
      throw new ValidationError('The title is missing');
    }

    // Update with org scoping - scopedUpdate verifies ownership first
    const updatedCurriculum = await scopedUpdate(orgContext, 'curriculums',
      { id: curriculumId },
      {
        title: title.trim(),
        description: description && (description.trim() || null),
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
