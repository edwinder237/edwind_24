import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id, listOf } from '../../../lib/api/accepts.js';
import {
  subOrgIdsOf,
  listCurriculumAssignments,
  saveCurriculumAssignments,
} from '../../../lib/learning/ownLearning';

// GET - The organisation's curriculums, and those of them the course is in
async function handleGet(req, res) {
  const result = await listCurriculumAssignments(prisma, subOrgIdsOf(req.orgContext), req.query.courseId);
  return res.status(200).json(result);
}

// POST - Set which of the organisation's curriculums the course is in
async function handlePost(req, res) {
  const { courseId, curriculumIds } = req.body;
  await saveCurriculumAssignments(prisma, subOrgIdsOf(req.orgContext), courseId, curriculumIds);
  return res.status(200).json({
    message: 'Curriculum assignments updated successfully'
  });
}

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { courseId: id('The course\'s number') } },
    POST: { body: { courseId: id('The course\'s number'), curriculumIds: listOf('The list of curriculums', id('a curriculum\'s number')) } },
  },
  GET: handleGet,
  POST: handlePost
});
