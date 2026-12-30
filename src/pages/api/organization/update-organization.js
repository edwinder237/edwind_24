import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { updateOwnOrganizationSettings } from '../../../lib/organization/organizationSettings';

export default createHandler({
  scope: 'admin',
  POST: async (req, res) => {
    // Acts on the signed-in organization only; see organizationSettings.js
    const { status, body } = await updateOwnOrganizationSettings({
      db: prisma,
      orgContext: req.orgContext,
      body: req.body
    });

    return res.status(status).json(body);
  }
});
