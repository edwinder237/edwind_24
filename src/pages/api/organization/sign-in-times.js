import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { choiceOf, SIGN_IN_TIMES, TIMES } from '../../../lib/auth/signIns.js';
import { changeOrganization } from '../../../lib/organization/changeOrganization.js';

/** When sign-ins end by themselves in the caller's organization: `choice`, one of `choices` (in seconds) */
export default createHandler({
  scope: 'admin',
  GET: async (req, res) => {
    const organization = await prisma.organizations.findUnique({ where: { id: req.orgContext.organizationId }, select: { info: true } });
    if (!organization) return res.status(404).json({ error: 'Organization not found' });
    return res.status(200).json({ choice: choiceOf(organization), choices: TIMES });
  },
  POST: async (req, res) => {
    const choice = req.body?.choice;
    if (!SIGN_IN_TIMES.includes(choice)) return res.status(400).json({ error: 'Please choose one of the two' });
    const isStored = await changeOrganization(prisma, { id: req.orgContext.organizationId }, ({ info }) => ({
      info: { ...info, signInTimes: choice },
      lastUpdated: new Date(),
      updatedby: req.orgContext.userId
    }));
    if (!isStored) return res.status(404).json({ error: 'Organization not found' });
    return res.status(200).json({ choice, choices: TIMES });
  }
});
