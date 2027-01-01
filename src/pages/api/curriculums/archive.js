/**
 * ============================================
 * PUT /api/curriculums/archive
 * ============================================
 *
 * Archives or restores a curriculum with org scoping verification.
 * Verifies curriculum belongs to user's organization before updating.
 */

import { id, oneOf } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { requireCurriculum } from '../../../lib/learning/ownLearning';
import { CURRICULUM_STATUS } from '../../../constants/index.js';

export default createHandler({
  scope: 'org',
  accepts: { PUT: { body: { id: id('The curriculum\'s number'), action: oneOf('What to do', ['archive', 'restore']) } } },
  PUT: async (req, res) => {
    const { id: curriculumId, action } = req.body;
    const newStatus = action === 'archive' ? CURRICULUM_STATUS.ARCHIVED : CURRICULUM_STATUS.ACTIVE;

    await requireCurriculum(req.db, curriculumId);
    const updatedCurriculum = await req.db.curriculums.update({
      where: { id: curriculumId },
      data: {
        status: newStatus,
        updatedAt: new Date()
      }
    });

    res.status(200).json({
      success: true,
      message: `Curriculum ${action === 'archive' ? 'archived' : 'restored'} successfully`,
      curriculum: updatedCurriculum
    });
  }
});
