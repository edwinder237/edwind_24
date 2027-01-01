/**
 * GET /api/internal/organizations/[id]/people
 *
 * How many people go and how many stay when this organization is switched off or deleted (Owner only).
 * The two windows ask this before the click. Numbers only.
 */

import { createHandler } from '../../../../../lib/api/createHandler';
import { text } from '../../../../../lib/api/accepts.js';
import prisma from '../../../../../lib/prisma';
import { countPeople, peopleOf } from '../../../../../lib/organization/organizationPeople.js';

export default createHandler({
  scope: 'platform',
  accepts: { GET: { query: { id: text('The organization\'s number') } } },
  GET: async (req, res) => {
    const { id } = req.query;
    if (!(await prisma.organizations.findUnique({ where: { id }, select: { id: true } }))) {
      return res.status(404).json({ error: 'Organization not found' });
    }
    return res.status(200).json(countPeople(await peopleOf(prisma, id)));
  }
});
