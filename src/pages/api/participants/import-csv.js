/**
 * ============================================
 * POST /api/participants/import-csv
 * ============================================
 *
 * Imports participants from CSV data into a project.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { anyRecord, id, listOf, readFields } from '../../../lib/api/accepts.js';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { findPeopleByAddress } from '../../../lib/participants/byAddress.js';
import { countNewPlaces } from '../../../lib/participants/newPlaces.js';
import { MOST_TIME, importPeople } from '../../../lib/participants/importPeople.js';
import { PEOPLE_PER_REQUEST } from '../../../lib/participants/peoplePerRequest.js';
import { IMPORTED_PERSON, takenText } from '../../../lib/participants/personFields.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

const STOPPED = 'The import had to stop before this person was saved. Nothing is wrong with the row: import the same file again, nobody is added twice.';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectId: id('The project\'s number'),
        // Each row is read by itself below: what is wrong with one is said of that one, and the others are imported
        participants: listOf('The list of people', anyRecord('a row'), { max: PEOPLE_PER_REQUEST, filled: true })
      }
    }
  },
  POST: async (req, res) => {
    const until = Date.now() + MOST_TIME;
    const { orgContext } = req;
    const { participants, projectId } = req.body;

    const found = await req.db.projects.findUnique({ where: { id: projectId }, select: { id: true, sub_organizationId: true, training_recipient: { select: { id: true } } } });
    if (!found) throw new NotFoundError('Project not found');
    const project = { id: found.id, sub_organizationId: found.sub_organizationId, trainingRecipientId: found.training_recipient?.id };
    if (!project.trainingRecipientId) {
      throw new ValidationError('Project has no training recipient. Cannot import participants: project must be linked to a training recipient');
    }

    const rows = participants.map((sent) => {
      const { values, says } = readFields(IMPORTED_PERSON, sent);
      return { sent, says, person: values && { ...values, email: values.email.toLowerCase() } };
    });

    // Before anything is saved: either there is a place for all of these people, or none of them is imported
    const addresses = [...new Set(rows.filter(({ person }) => person).map(({ person }) => person.email))];
    const here = await findPeopleByAddress(req.db, project.sub_organizationId, addresses);
    const newPlaces = await countNewPlaces(req.db, addresses.length, { id: { in: [...here.values()].map(({ id }) => id) } });
    if (newPlaces > 0) {
      const limitCheck = await enforceResourceLimit(orgContext.organizationId, RESOURCES.PARTICIPANTS, newPlaces);
      if (!limitCheck.allowed) {
        const left = Math.max(0, limitCheck.body.available);
        return res.status(limitCheck.status).json({
          ...limitCheck.body,
          message: `Your plan has room for ${left} more ${left === 1 ? 'person' : 'people'}, and this list needs ${newPlaces}. ${participants.length === 1 ? 'This person was not imported.' : `None of these ${participants.length} were imported.`}`
        });
      }
    }

    const createdParticipants = [];
    const errors = [];
    const withoutRole = [];
    const alreadyHere = [];

    const roles = await req.db.sub_organization_participant_role.findMany({
      where: { isActive: true, sub_organizationId: project.sub_organizationId },
      select: { id: true, title: true }
    });
    /** A role by its number, otherwise by its title */
    const roleFor = (given) => {
      const title = given.toLowerCase().trim();
      return (roles.find(({ id }) => id === Number(given)) ?? roles.find((role) => role.title.toLowerCase() === title))?.id ?? null;
    };

    const outcomes = await importPeople(req.db, { project, roleFor, rows: rows.filter(({ person }) => person), here, until });
    // One line for each refused row, and one for all when it wasn't a row
    for (const error of new Set([...outcomes.values()].flatMap((outcome) => outcome.error ?? []))) logFailure('Error processing participant:', error, req);
    for (const row of rows) {
      const { sent, says, person } = row;
      if (says) {
        errors.push({ email: sent.email, error: `${says}.` });
        continue;
      }
      const { error, isStopped, participant, isNew, roleNotFound, notTaken } = outcomes.get(row);
      if (error) {
        errors.push({
          email: sent.email,
          error: isStopped ? STOPPED : takenText(error) ?? 'This person could not be imported. Check the row and try again.'
        });
        continue;
      }
      createdParticipants.push({
        id: participant.id,
        email: participant.email,
        firstName: participant.firstName,
        lastName: participant.lastName,
        status: isNew ? 'created' : 'existing'
      });
      if (roleNotFound) {
        withoutRole.push({
          email: sent.email,
          error: `Imported without a role: this project has no role "${person.roleId}".`
        });
      }
      if (notTaken.length > 0) {
        alreadyHere.push({
          email: sent.email,
          error: `Was here already, and stays as they are. Not taken from the file: ${notTaken.join(', ')}.`
        });
      }
    }

    const result = { createdParticipants, errors };

    return res.status(200).json({
      success: true,
      message: `Successfully processed ${result.createdParticipants.length} participants`,
      data: {
        imported: result.createdParticipants,
        errors: result.errors,
        withoutRole,
        alreadyHere, // who keeps what the file says otherwise
        summary: {
          total: participants.length,
          successful: result.createdParticipants.length,
          failed: result.errors.length,
          newParticipants: result.createdParticipants.filter(p => p.status === 'created').length,
          existingParticipants: result.createdParticipants.filter(p => p.status === 'existing').length
        }
      }
    });
  }
});
