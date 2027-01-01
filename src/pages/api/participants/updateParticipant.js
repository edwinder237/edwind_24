/**
 * ============================================
 * POST/PUT /api/participants/updateParticipant
 * ============================================
 *
 * Updates a participant's information.
 *
 * With the status "terminated" a project can be named: then the person is taken out of it in the same step, as
 * projects/db-delete-project_participant does it, and the answer has `removedFromProject`. Both are saved, or neither.
 * The status is the person's, in all of their projects; without a project they stay in all of them.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { formOf, id, key, optional } from '../../../lib/api/accepts.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { CHANGED_PERSON, changesOf, takenText } from '../../../lib/participants/personFields.js';
import { requireParticipantRole, withOwnLinks } from '../../../lib/participants/toolAccessScope';
import { leaveProject } from '../../../lib/projects/projectMembers.js';
import { PARTICIPANT_STATUS } from '../../../constants/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

const FIELDS = {
  body: {
    participantId: key('The participant'),
    updates: formOf('The change', CHANGED_PERSON),
    projectId: optional(id('The project\'s number'))
  }
};

async function updateHandler(req, res) {
  const { orgContext } = req;
  const { participantId, projectId, updates: { role, ...texts } } = req.body;

  // The participant must be the organisation's own, before anything else
  const saved = await req.db.participants.findUnique({ where: { id: participantId } });
  if (!saved) throw new NotFoundError('Participant not found');
  if (projectId && texts.participantStatus !== PARTICIPANT_STATUS.TERMINATED) {
    throw new ValidationError('A project belongs only to the status "terminated": the person is taken out of it');
  }
  const enrolment = projectId && await req.db.project_participants.findFirst({ where: { projectId, participantId }, select: { id: true } });
  if (projectId && !enrolment) throw new NotFoundError('This person is not in this project');
  const changes = { ...changesOf(texts, saved), updatedby: orgContext.userId, lastUpdated: new Date() };

  try {
    if (role === null) changes.role = { disconnect: true };
    if (role) {
      // The role must be one of the participant's own sub-organisation, and
      // active unless it is the one already set
      await requireParticipantRole(req.db, saved.sub_organization, role, saved.roleId ?? null);
      changes.role = { connect: { id: role } };
    }

    const change = (db) => db.participants.update({
      where: { id: participantId },
      data: changes,
      include: {
        role: {
          select: {
            id: true,
            title: true,
            description: true,
            sub_organizationId: true
          }
        },
        training_recipient: true,
        toolAccesses: {
          where: {
            isActive: true
          },
          orderBy: {
            tool: 'asc'
          }
        }
      }
    });
    const [updatedParticipant, left] = enrolment
      ? await req.db.$transaction(async (db) => [await change(db), await leaveProject(db, [enrolment.id])])
      : [await change(req.db), null];

    return res.status(200).json({
      message: "Participant updated successfully",
      participant: withOwnLinks(updatedParticipant, orgContext.subOrganizationIds),
      ...(left && { removedFromProject: { projectId, projectParticipantId: enrolment.id, groupMembershipsRemoved: left.groups, eventAttendeesRemoved: left.sessions } })
    });
  } catch (error) {
    logFailure('Error updating participant:', error, req);

    if (error.code === 'P2025') {
      throw new NotFoundError('Participant not found');
    }

    const taken = takenText(error);
    if (taken) throw new ValidationError(taken);

    throw error;
  }
}

export default createHandler({
  scope: 'org',
  accepts: { POST: FIELDS, PUT: FIELDS },
  POST: updateHandler,
  PUT: updateHandler
});
