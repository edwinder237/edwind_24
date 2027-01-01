/**
 * ============================================
 * DELETE /api/instructors/deleteInstructor
 * ============================================
 *
 * Deletes an instructor by ID.
 * Only deletes instructors belonging to the user's organization.
 */

import { id as numberOf } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique, scopedDelete } from '../../../lib/prisma/scopedQueries.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { query: { id: numberOf('The instructor\'s number') } } },
  DELETE: async (req, res) => {
    const { orgContext } = req;
    const { id } = req.query;

    // Verify instructor exists and belongs to user's organization
    const existingInstructor = await scopedFindUnique(orgContext, 'instructors', {
      where: { id }
    });

    if (!existingInstructor) {
      throw new NotFoundError('Instructor not found');
    }

    // Delete the instructor
    await scopedDelete(orgContext, 'instructors', { id });

    res.status(200).json({
      success: true,
      message: 'Instructor deleted successfully'
    });
  }
});
