import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { listOf, optional, recordOf, text } from '../../../lib/api/accepts.js';
import { inviteFirstTeam, TURN } from '../../../lib/onboarding/firstTeam.js';
import { signupStep } from '../../../lib/signup/codeStep.js';
import { invitationService } from '../../../lib/users/newUsers.js';

// One invitation can take 12 seconds when the service doesn't answer, and a request can count on 15.
// Between two turns (firstTeam.js), so that as many begin in every request
const LAST_START = 2.5 * TURN;

/** Invites the people named at the sign-up, right after it. The payment comes later, so it isn't asked for here. */
export default createHandler({
  scope: 'admin',
  skipSubscriptionCheck: true,
  accepts: {
    POST: {
      body: {
        teamInvites: optional(listOf('The list of people', recordOf('a person', { email: optional(text('the email address')), role: optional(text('the role')) })))
      }
    }
  },
  POST: signupStep(async (req, res) => {
    const { organizationId, workosOrgId, userId } = req.orgContext;
    const answer = await inviteFirstTeam({
      db: prisma,
      workos: invitationService(),
      workosUserId: userId,
      organization: { organizationId, workosOrgId },
      teamInvites: req.body.teamInvites,
      until: Date.now() + LAST_START
    });
    return res.status(200).json(answer);
  })
});
