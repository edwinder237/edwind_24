import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { toId } from '../../../lib/calendar/eventLinks.js';
import { subOrgIdsOf, requireModule } from '../../../lib/learning/ownLearning';
import { requireOwnRecord } from '../../../lib/learning/ownRecords';

// GET - Fetch module objectives
async function getModuleObjectives(req, res) {
  const { moduleId } = req.query;

  if (!moduleId) {
    return res.status(400).json({ error: 'moduleId is required' });
  }

  const parsedModuleId = toId(moduleId);
  if (parsedModuleId === null) {
    return res.status(400).json({ error: 'Invalid moduleId: must be a number' });
  }

  // The module must be the organisation's own
  await requireModule(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);

  const objectives = await prisma.module_objectives.findMany({
    where: { moduleId: parsedModuleId },
    orderBy: { objectiveOrder: 'asc' }
  });

  return res.status(200).json({
    success: true,
    objectives: objectives
  });
}

// POST - Create module objective
async function createModuleObjective(req, res) {
  const { moduleId, objective } = req.body || {};

  if (!moduleId || !objective || typeof objective !== 'string') {
    return res.status(400).json({
      error: 'Missing required fields: moduleId and objective'
    });
  }

  const parsedModuleId = toId(moduleId);
  if (parsedModuleId === null) {
    return res.status(400).json({ error: 'Invalid moduleId: must be a number' });
  }

  // The module must be the organisation's own
  await requireModule(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);

  // Get the next order number
  const lastObjective = await prisma.module_objectives.findFirst({
    where: { moduleId: parsedModuleId },
    orderBy: { objectiveOrder: 'desc' }
  });

  const nextOrder = lastObjective ? lastObjective.objectiveOrder + 1 : 1;

  const newObjective = await prisma.module_objectives.create({
    data: {
      moduleId: parsedModuleId,
      objective: objective.trim(),
      objectiveOrder: nextOrder,
      createdBy: req.orgContext.userId
    }
  });

  return res.status(201).json({
    success: true,
    message: 'Module objective created successfully',
    objective: newObjective
  });
}

// PUT - Update module objective
async function updateModuleObjective(req, res) {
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

  // The objective must be of one of the organisation's own modules
  const existingObjective = await requireOwnRecord(prisma, 'module_objectives', subOrgIdsOf(req.orgContext), parsedId, 'Module objective');

  const updatedObjective = await prisma.module_objectives.update({
    where: { id: parsedId },
    data: {
      objective: objective.trim(),
      updatedBy: req.orgContext.userId
    }
  });

  return res.status(200).json({
    success: true,
    message: 'Module objective updated successfully',
    objective: updatedObjective
  });
}

// DELETE - Delete module objective
async function deleteModuleObjective(req, res) {
  const { id } = req.query;

  if (!id) {
    return res.status(400).json({ error: 'id is required' });
  }

  const parsedId = toId(id);
  if (parsedId === null) {
    return res.status(400).json({ error: 'Invalid id: must be a number' });
  }

  // The objective must be of one of the organisation's own modules
  const existingObjective = await requireOwnRecord(prisma, 'module_objectives', subOrgIdsOf(req.orgContext), parsedId, 'Module objective');

  await prisma.module_objectives.delete({
    where: { id: parsedId }
  });

  // Reorder remaining objectives
  const remainingObjectives = await prisma.module_objectives.findMany({
    where: { moduleId: existingObjective.moduleId },
    orderBy: { objectiveOrder: 'asc' }
  });

  // Update order numbers
  for (let i = 0; i < remainingObjectives.length; i++) {
    await prisma.module_objectives.update({
      where: { id: remainingObjectives[i].id },
      data: { objectiveOrder: i + 1 }
    });
  }

  return res.status(200).json({
    success: true,
    message: 'Module objective deleted successfully'
  });
}

export default createHandler({
  scope: 'org',
  GET: getModuleObjectives,
  POST: createModuleObjective,
  PUT: updateModuleObjective,
  DELETE: deleteModuleObjective
});
