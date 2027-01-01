/**
 * ============================================
 * DELETE /api/training-recipients/delete
 * ============================================
 *
 * Deletes a training recipient with org scoping verification.
 * Verifies recipient belongs to user's organization before deleting.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { body: { id: id('The training recipient\'s number') } } },
  DELETE: async (req, res) => {

  const { orgContext } = req;
  const recipientId = req.body.id;

  // Check if recipient exists and belongs to org
  const existingRecipient = await req.db.training_recipients.findUnique({ where: { id: recipientId }, select: { id: true } });
  if (!existingRecipient) {
    throw new NotFoundError('Training recipient not found');
  }

  // Check if recipient has associated projects, deleted ones as well. By the link and not through req.db: nothing is
  // deleted underneath a project, whoever's it is
  const projectCount = await prisma.projects.count({ where: { trainingRecipientId: recipientId, deletedAt: {} } });
  if (projectCount > 0) {
    return res.status(400).json({
      error: `Cannot delete training recipient. It has ${projectCount} associated project(s). Please remove or reassign projects first.`
    });
  }

  // Its participants and the training recipient are marked as deleted together, or none of them
  const deleted = { deletedAt: new Date(), deletedBy: orgContext.userId };
  const { count: deletedParticipants } = await req.db.$transaction(async (db) => {
    const people = await db.participants.updateMany({ where: { trainingRecipientId: recipientId, deletedAt: null }, data: deleted });
    await db.training_recipients.update({ where: { id: recipientId }, data: { ...deleted, status: 'deleted' } });
    return people;
  });

  return res.status(200).json({
    success: true,
    message: `Training recipient and ${deletedParticipants} participant(s) archived successfully`,
    deletedParticipants
  });
  }
});
