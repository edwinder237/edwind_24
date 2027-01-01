import prisma from '../../../lib/prisma';
import { id as idKind } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { requireAssessment } from '../../../lib/api/orgGuards.js';
import { ownsRecord, readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { query: { id: idKind('The assessment\'s number') } } },
  DELETE: async (req, res) => {
    const { id } = req.query;

    // The assessment must belong to a course of the caller's organization
    const assessment = await requireAssessment(req, id, {
      include: {
        participant_scores: {
          select: { participant: { select: { project: { select: { sub_organizationId: true } } } } }
        }
      }
    });

    // Check if there are any participant scores
    if (assessment.participant_scores.length > 0) {
      // The number is given only when every score is one of the organization's own enrolments
      const subOrganizationIds = readSubOrganizationIds(req.orgContext);
      const scoreCount = assessment.participant_scores.length;
      const allOwn = assessment.participant_scores.every((score) =>
        ownsRecord(score.participant?.project?.sub_organizationId, subOrganizationIds)
      );
      return res.status(400).json({
        error: `Cannot delete assessment. ${allOwn ? `${scoreCount} participant score(s)` : 'Participant scores'} exist. Consider deactivating instead.`,
        hasScores: true,
        ...(allOwn && { scoreCount })
      });
    }

    // Delete the assessment (will cascade to configs)
    await prisma.course_assessments.delete({
      where: { id: assessment.id }
    });

    res.status(200).json({
      success: true,
      message: 'Assessment deleted successfully'
    });
  }
});
