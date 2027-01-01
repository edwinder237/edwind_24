import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { LONG, id, text } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';
import { requireOwnRecord } from '../../../lib/learning/ownRecords';
import { placeAtTheEnd } from '../../../lib/learning/places.js';

// GET - Fetch course objectives
async function getCourseObjectives(req, res) {
  const { courseId } = req.query;

  // The course must be the organisation's own
  await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

  const objectives = await prisma.course_objectives.findMany({
    where: { courseId },
    orderBy: { objectiveOrder: 'asc' }
  });

  return res.status(200).json({
    success: true,
    objectives: objectives
  });
}

// POST - Create course objective
async function createCourseObjective(req, res) {
  const { courseId, objective } = req.body;

  // The course must be the organisation's own
  await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

  // At the end of the course's objectives
  const newObjective = await prisma.$transaction(async (tx) => tx.course_objectives.create({
    data: {
      courseId,
      objective: objective.trim(),
      objectiveOrder: await placeAtTheEnd(tx.course_objectives, 'objectiveOrder', { courseId }),
      createdBy: req.orgContext.userId
    }
  }));

  return res.status(201).json({
    success: true,
    message: 'Course objective created successfully',
    objective: newObjective
  });
}

// PUT - Update course objective
async function updateCourseObjective(req, res) {
  const { id: objectiveId, objective } = req.body;

  // The objective must be of one of the organisation's own courses
  const existingObjective = await requireOwnRecord(prisma, 'course_objectives', subOrgIdsOf(req.orgContext), objectiveId, 'Course objective');

  const updatedObjective = await prisma.course_objectives.update({
    where: { id: objectiveId },
    data: {
      objective: objective.trim(),
      updatedBy: req.orgContext.userId
    }
  });

  return res.status(200).json({
    success: true,
    message: 'Course objective updated successfully',
    objective: updatedObjective
  });
}

// DELETE - Delete course objective
async function deleteCourseObjective(req, res) {
  const { id: objectiveId } = req.query;

  // The objective must be of one of the organisation's own courses
  const existingObjective = await requireOwnRecord(prisma, 'course_objectives', subOrgIdsOf(req.orgContext), objectiveId, 'Course objective');

  await prisma.course_objectives.delete({
    where: { id: objectiveId }
  });

  // Reorder remaining objectives
  const remainingObjectives = await prisma.course_objectives.findMany({
    where: { courseId: existingObjective.courseId },
    orderBy: { objectiveOrder: 'asc' }
  });

  // Update order numbers
  for (let i = 0; i < remainingObjectives.length; i++) {
    await prisma.course_objectives.update({
      where: { id: remainingObjectives[i].id },
      data: { objectiveOrder: i + 1 }
    });
  }

  return res.status(200).json({
    success: true,
    message: 'Course objective deleted successfully'
  });
}

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { courseId: id('The course\'s number') } },
    POST: { body: { courseId: id('The course\'s number'), objective: text('The objective', { max: LONG }) } },
    PUT: { body: { id: id('The objective\'s number'), objective: text('The objective', { max: LONG }) } },
    DELETE: { query: { id: id('The objective\'s number') } },
  },
  GET: getCourseObjectives,
  POST: createCourseObjective,
  PUT: updateCourseObjective,
  DELETE: deleteCourseObjective
});
