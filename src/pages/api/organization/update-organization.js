import { createHandler } from '../../../lib/api/createHandler';
import { STAYS, id, optional, text } from '../../../lib/api/accepts.js';
import prisma from '../../../lib/prisma';
import { updateOwnOrganizationSettings } from '../../../lib/organization/organizationSettings';

export default createHandler({
  scope: 'admin',
  accepts: {
    POST: {
      body: {
        organizationId: optional(text('The organization\'s number')),
        organizationName: optional(text('The name of the organization'), { empty: STAYS }),
        description: optional(text('The description')),
        subOrganizationId: optional(id('The sub-organization\'s number')),
        subOrganizationName: optional(text('The name of the sub-organization')),
        address: optional(text('The address')),
        phone: optional(text('The telephone number')),
        email: optional(text('The email address')),
        website: optional(text('The website'))
      }
    }
  },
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
