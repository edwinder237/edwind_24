import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { toId } from '../../../lib/calendar/eventLinks.js';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';
import { requireOwnRecord } from '../../../lib/learning/ownRecords';

// GET - Fetch course objectives
async function getCourseObjectives(req, res) {
  const { courseId } = req.query;

  if (!courseId) {
    return res.status(400).json({ error: 'courseId is required' });
  }

  const parsedCourseId = toId(courseId);
  if (parsedCourseId === null) {
    return res.status(400).json({ error: 'Invalid courseId: must be a number' });
  }

  // The course must be the organisation's own
  await requireCourse(prisma, subOrgIdsOf(req.orgContext), parsedCourseId);

  const objectives = await prisma.course_objectives.findMany({
    where: { courseId: parsedCourseId },
    orderBy: { objectiveOrder: 'asc' }
  });

  return res.status(200).json({
    success: true,
    objectives: objectives
  });
}

// POST - Create course objective
async function createCourseObjective(req, res) {
  const { courseId, objective } = req.body || {};

  if (!courseId || !objective || typeof objective !== 'string') {
    return res.status(400).json({
      error: 'Missing required fields: courseId and objective'
    });
  }

  const parsedCourseId = toId(courseId);
  if (parsedCourseId === null) {
    return res.status(400).json({ error: 'Invalid courseId: must be a number' });
  }

  // The course must be the organisation's own
  await requireCourse(prisma, subOrgIdsOf(req.orgContext), parsedCourseId);

  // Get the next order number
  const lastObjective = await prisma.course_objectives.findFirst({
    where: { courseId: parsedCourseId },
    orderBy: { objectiveOrder: 'desc' }
  });

  const nextOrder = lastObjective ? lastObjective.objectiveOrder + 1 : 1;

  const newObjective = await prisma.course_objectives.create({
    data: {
      courseId: parsedCourseId,
      objective: objective.trim(),
      objectiveOrder: nextOrder,
      createdBy: req.orgContext.userId
    }
  });

  return res.status(201).json({
    success: true,
    message: 'Course objective created successfully',
    objective: newObjective
  });
}

// PUT - Update course objective
async function updateCourseObjective(req, res) {
  const { id, objective } = req.body || {};

  if (!id || !objective || typeof objective !== 'string') {
    return res.status(400).json({
      error: 'Missing required fields: id and objective'
    });
  }

  const parsedId = toId(id);
  if (parsedId === null) {
    return res.status(400).json({ error: 'Invalid id: must be a number' });
  }

  // The objective must be of one of the organisation's own courses
  const existingObjective = await requireOwnRecord(prisma, 'course_objectives', subOrgIdsOf(req.orgContext), parsedId, 'Course objective');

  const updatedObjective = await prisma.course_objectives.update({
    where: { id: parsedId },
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
  const { id } = req.query;

  if (!id) {
    return res.status(400).json({ error: 'id is required' });
  }

  const parsedId = toId(id);
  if (parsedId === null) {
    return res.status(400).json({ error: 'Invalid id: must be a number' });
  }

  // The objective must be of one of the organisation's own courses
  const existingObjective = await requireOwnRecord(prisma, 'course_objectives', subOrgIdsOf(req.orgContext), parsedId, 'Course objective');

  await prisma.course_objectives.delete({
    where: { id: parsedId }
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
  GET: getCourseObjectives,
  POST: createCourseObjective,
  PUT: updateCourseObjective,
  DELETE: deleteCourseObjective
});
