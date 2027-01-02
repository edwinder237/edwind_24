import { createHandler } from '../../../lib/api/createHandler';
import { id, text, trimmed } from '../../../lib/api/accepts.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { findPeopleByAddress } from '../../../lib/participants/byAddress.js';
import { withOwnLinks } from '../../../lib/participants/toolAccessScope';

/**
 * POST /api/participants/check-training-recipient: which client the person belongs to whom a project would get for this
 * address, for the window that adds somebody to it. Found as projects/db-create-project_participant finds them. It only
 * reads; the address is in the body, so it isn't part of a link.
 */
export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number'), email: trimmed(text('The email address')) } } },
  POST: async (req, res) => {
    const project = await requireProject(req, req.body.projectId, { select: { id: true, sub_organizationId: true } });
    const email = req.body.email.toLowerCase();
    const found = (await findPeopleByAddress(req.db, project.sub_organizationId, [email], {
      select: { email: true, trainingRecipientId: true, training_recipient: { select: { name: true, sub_organizationId: true } } }
    })).get(email);
    if (!found) return res.status(200).json({ success: true, participant: null });

    const { email: _, ...participant } = withOwnLinks(found, req.orgContext.subOrganizationIds);
    res.status(200).json({ success: true, participant });
  }
});
