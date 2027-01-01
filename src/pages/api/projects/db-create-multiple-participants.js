import { createHandler } from '../../../lib/api/createHandler';
import { id, listOf } from '../../../lib/api/accepts.js';
import prisma from '../../../lib/prisma';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { CHOSEN_PERSON } from '../../../lib/participants/personFields.js';
import { MAX_PEOPLE_PER_REQUEST } from '../../../lib/projects/ownProject.js';
import { enrolParticipants, listProjectEnrolments } from '../../../lib/projects/projectMembers';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectId: id('The project\'s number'),
        newParticipants: listOf('The list of people', CHOSEN_PERSON, { max: MAX_PEOPLE_PER_REQUEST, filled: true })
      }
    }
  },
  POST: async (req, res) => {
    // The project and the people are looked up inside the signed-in organization before anything is written
    const outcome = await enrolParticipants({
      db: prisma,
      orgContext: req.orgContext,
      projectId: req.body.projectId,
      participants: req.body.newParticipants,
      checkLimit: count => enforceResourceLimit(req.orgContext.organizationId, RESOURCES.PARTICIPANTS, count)
    });

    if (outcome.error) {
      if (outcome.error.body) return res.status(outcome.error.status).json(outcome.error.body);
      return res.status(outcome.error.status).json({
        success: false,
        error: outcome.error.message,
        message: outcome.error.message
      });
    }

    const projectId = outcome.projectId;
    const createdCount = outcome.created;
    const reactivatedCount = outcome.reactivated;

    // The list of this project's enrolments, without tool logins or other private fields
    const enrolments = await listProjectEnrolments({ db: prisma, projectId });
    const allProjectParticipants = projectAnswer(enrolments, readSubOrganizationIds(req.orgContext));

    // Build success message
    let message = '';
    if (createdCount > 0 && reactivatedCount > 0) {
      message = `Successfully added ${createdCount} new participant(s) and reactivated ${reactivatedCount} previously inactive participant(s)`;
    } else if (createdCount > 0) {
      message = `Successfully added ${createdCount} new participant(s)`;
    } else if (reactivatedCount > 0) {
      message = `Successfully reactivated ${reactivatedCount} previously inactive participant(s)`;
    } else {
      message = 'All selected participants are already actively enrolled in this project';
    }

    res.status(200).json({
      message,
      participants: allProjectParticipants,
      stats: {
        created: createdCount,
        reactivated: reactivatedCount,
        total: createdCount + reactivatedCount
      }
    });
  }
});
