import { id as idKind } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { requireAssessment } from '../../../lib/api/orgGuards.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { query: { id: idKind('The assessment\'s number') } } },
  DELETE: async (req, res) => {
    const { id } = req.query;

    // The assessment must belong to a course of the caller's organization
    const assessment = await requireAssessment(req, id, { select: { id: true, _count: { select: { participant_scores: true } } } });

    // Its scores would go with it, so every one of them counts: $raw also sees a score in another organization's project
    const scoreCount = await req.db.$raw.participant_assessment_scores.count({ where: { courseAssessmentId: assessment.id } });
    if (scoreCount > 0) {
      // The number is given only when every score is one of the organization's own enrolments
      const allOwn = scoreCount === assessment._count.participant_scores;
      return res.status(400).json({
        error: `Cannot delete assessment. ${allOwn ? `${scoreCount} participant score(s)` : 'Participant scores'} exist. Consider deactivating instead.`,
        hasScores: true,
        ...(allOwn && { scoreCount })
      });
    }

    // Delete the assessment (will cascade to configs)
    await req.db.course_assessments.delete({
      where: { id: assessment.id }
    });

    res.status(200).json({
      success: true,
      message: 'Assessment deleted successfully'
    });
  }
});
