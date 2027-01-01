import { createHandler } from '../../../lib/api/createHandler';
import prisma from "../../../lib/prisma";
import { readNumericId, readEnrolmentIds, requireEnrolments } from '../../../lib/participants/toolAccessScope';
import { takeOutOfProject } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    // Whole-number ids, without repeats, a limited number at a time
    const ids = readEnrolmentIds(req.body?.participantIds);
    const projectId = req.body?.projectId ? readNumericId(req.body.projectId, 'project') : null;

    // All or nothing: every enrolment must be in one of the organisation's own projects
    await requireEnrolments(prisma, req.orgContext.subOrganizationIds, ids, projectId);

    const ended = await takeOutOfProject(prisma, ids);

    res.status(200).json({
      message: `${ended.people} participants successfully marked as removed`,
      count: ended.people,
      eventAttendeesRemoved: ended.sessions
    });
  }
});
