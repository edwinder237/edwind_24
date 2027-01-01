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
import { requireOwnRecord } from '../../../lib/learning/ownRecords.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { query: { id: numberOf('The instructor\'s number') } } },
  DELETE: async (req, res) => {
    const { id } = req.query;

    // Verify instructor exists and belongs to user's organization
    await requireOwnRecord(req.db, 'instructors', id, 'Instructor');

    // Delete the instructor
    await req.db.instructors.delete({ where: { id } });

    res.status(200).json({
      success: true,
      message: 'Instructor deleted successfully'
    });
  }
});
