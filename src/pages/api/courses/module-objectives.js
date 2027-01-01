import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { LONG, id, text } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireModule } from '../../../lib/learning/ownLearning';
import { requireOwnRecord } from '../../../lib/learning/ownRecords';
import { placeAtTheEnd } from '../../../lib/learning/places.js';

// GET - Fetch module objectives
async function getModuleObjectives(req, res) {
  const { moduleId } = req.query;

  // The module must be the organisation's own
  await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);

  const objectives = await prisma.module_objectives.findMany({
    where: { moduleId },
    orderBy: { objectiveOrder: 'asc' }
  });

  return res.status(200).json({
    success: true,
    objectives: objectives
  });
}

// POST - Create module objective
async function createModuleObjective(req, res) {
  const { moduleId, objective } = req.body;

  // The module must be the organisation's own
  await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);

  // At the end of the module's objectives
  const newObjective = await prisma.$transaction(async (tx) => tx.module_objectives.create({
    data: {
      moduleId,
      objective: objective.trim(),
      objectiveOrder: await placeAtTheEnd(tx.module_objectives, 'objectiveOrder', { moduleId }),
      createdBy: req.orgContext.userId
    }
  }));

  return res.status(201).json({
    success: true,
    message: 'Module objective created successfully',
    objective: newObjective
  });
}

// PUT - Update module objective
async function updateModuleObjective(req, res) {
  const { id: objectiveId, objective } = req.body;

  // The objective must be of one of the organisation's own modules
  const existingObjective = await requireOwnRecord(prisma, 'module_objectives', subOrgIdsOf(req.orgContext), objectiveId, 'Module objective');

  const updatedObjective = await prisma.module_objectives.update({
    where: { id: objectiveId },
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
  const { id: objectiveId } = req.query;

  // The objective must be of one of the organisation's own modules
  const existingObjective = await requireOwnRecord(prisma, 'module_objectives', subOrgIdsOf(req.orgContext), objectiveId, 'Module objective');

  await prisma.module_objectives.delete({
    where: { id: objectiveId }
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
  accepts: {
    GET: { query: { moduleId: id('The module\'s number') } },
    POST: { body: { moduleId: id('The module\'s number'), objective: text('The objective', { max: LONG }) } },
    PUT: { body: { id: id('The objective\'s number'), objective: text('The objective', { max: LONG }) } },
    DELETE: { query: { id: id('The objective\'s number') } },
  },
  GET: getModuleObjectives,
  POST: createModuleObjective,
  PUT: updateModuleObjective,
  DELETE: deleteModuleObjective
});
