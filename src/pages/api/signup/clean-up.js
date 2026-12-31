import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { cleanUpLimits } from '../../../lib/signup/signupLimits.js';

/**
 * Deletes the counts that the sign-up limits no longer need. The host calls it every eight hours
 * (vercel.json). Anybody could: it takes nothing, tells nothing, and deletes only what is due.
 */
export default createHandler({
  scope: 'public',
  POST: async (req, res) => {
    await cleanUpLimits(prisma);
    return res.status(204).end();
  }
});
