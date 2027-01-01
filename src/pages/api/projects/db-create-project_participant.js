import { createHandler } from '../../../lib/api/createHandler';
import { formOf, id, optional, text, trimmed } from '../../../lib/api/accepts.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../lib/errors/index.js';
import { enforceResourceLimit } from "../../../lib/features/subscriptionService";
import { RESOURCES } from "../../../lib/features/featureAccess";
import { findPeopleByAddress } from '../../../lib/participants/byAddress.js';
import { NEW_PERSON, takenText } from '../../../lib/participants/personFields.js';
import { withOwnLinks } from "../../../lib/participants/toolAccessScope";
import { countNewPlaces } from "../../../lib/participants/newPlaces.js";
import { enrol, joinGroup } from '../../../lib/projects/projectMembers';

const GROUP_COLOR = '#1976d2';

/**
 * Adds one person to a project: somebody new, or whoever the organization knows by this address. With a group, they
 * are in it and on its sessions. All of it is saved, or nothing.
 */
export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectId: id('The project\'s number'),
        newParticipant: formOf('The form', {
          participant: formOf('The person', NEW_PERSON),
          group: optional(trimmed(text('The name of the group')))
        })
      }
    }
  },
  POST: async (req, res) => {
    const { orgContext } = req;
    const { projectId, newParticipant: { participant: typed, group: groupName } } = req.body;
    const email = typed.email.toLowerCase();

    const found = await req.db.projects.findUnique({ where: { id: projectId }, select: { id: true, sub_organizationId: true, training_recipient: { select: { id: true } } } });
    if (!found) throw new NotFoundError('Cannot find the project or you don\'t have access to it');
    const project = { id: found.id, sub_organizationId: found.sub_organizationId, trainingRecipientId: found.training_recipient?.id };
    if (!project.trainingRecipientId) throw new ValidationError('Cannot create participant: project must be linked to a training recipient');

    // Known in the project's own sub-organization only
    const known = (await findPeopleByAddress(req.db, project.sub_organizationId, [email], {
      select: { id: true, email: true, firstName: true, lastName: true, projects: { where: { projectId: project.id }, select: { status: true } } }
    })).get(email);
    if (known?.projects.some(({ status }) => status !== 'removed')) {
      throw new ConflictError(`${known.firstName} ${known.lastName} is already enrolled in this project.`);
    }

    // The plan's limit, for who is in no project yet
    if (!known || await countNewPlaces(req.db, 1, { id: known.id }) > 0) {
      const limitCheck = await enforceResourceLimit(orgContext.organizationId, RESOURCES.PARTICIPANTS);
      if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);
    }

    if (!known && typed.roleId) {
      const role = await req.db.sub_organization_participant_role.findFirst({
        where: { id: typed.roleId, sub_organizationId: project.sub_organizationId, isActive: true },
        select: { id: true }
      });
      if (!role) throw new ValidationError('This role is not one of this project\'s roles. Choose another one.');
    }

    const save = async (db) => {
      const person = known ?? await db.participants.create({
        data: {
          ...typed,
          email,
          participantStatus: typed.participantStatus ?? 'active',
          trainingRecipientId: project.trainingRecipientId,
          sub_organization: project.sub_organizationId,
          profilePrefs: {},
          credentials: {}
        },
        select: { id: true }
      });
      const enrolleeId = await enrol(db, project, person.id);

      if (groupName) {
        const group = await db.groups.findFirst({ where: { groupName, projectId: project.id }, select: { id: true } })
          ?? await db.groups.create({ data: { groupName, projectId: project.id, chipColor: GROUP_COLOR }, select: { id: true } });
        await joinGroup(db, { projectId: project.id, groupId: group.id, enrolleeIds: [enrolleeId] });
      }

      return db.project_participants.findUnique({
        where: { id: enrolleeId },
        include: {
          participant: { include: { training_recipient: true, role: true } },
          group: { include: { group: true } }
        }
      });
    };

    const saved = await req.db.$transaction(save).catch((error) => {
      const taken = takenText(error);
      throw taken ? new ConflictError(taken) : error;
    });

    const participant = withOwnLinks(saved.participant, orgContext.subOrganizationIds);
    res.status(200).json({
      success: true,
      message: `${participant.firstName} ${participant.lastName} has been successfully added to the project`,
      participant,
      projectParticipant: { ...saved, participant },
      wasExisting: Boolean(known?.projects.length)
    });
  }
});
