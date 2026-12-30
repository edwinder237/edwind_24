import prisma from '../../../../../lib/prisma';
import { createHandler } from '../../../../../lib/api/createHandler';
import { ConflictError, ValidationError } from '../../../../../lib/errors/index.js';
import {
  readParticipantId,
  readNumericId,
  requireParticipant,
  requireToolAccess,
  readOwnOrganizationToolId,
} from '../../../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  PUT: updateToolAccess,
  DELETE: deleteToolAccess
});

// The participant must be the organisation's own, and the login that participant's
async function ownToolAccess(req) {
  const participantId = readParticipantId(req.query.participantId);
  const toolAccessId = readNumericId(req.query.toolAccessId, 'tool access');
  await requireParticipant(prisma, req.orgContext.subOrganizationIds, participantId);
  const toolAccess = await requireToolAccess(prisma, participantId, toolAccessId);
  return { participantId, toolAccessId, toolAccess };
}

async function updateToolAccess(req, res) {
  const { tool, toolType, toolUrl, toolDescription, username, accessCode, isActive } = req.body || {};

  if (!tool || !username || !accessCode) {
    throw new ValidationError('Tool name, username, and access code are required');
  }

  const { participantId, toolAccessId, toolAccess: existingToolAccess } = await ownToolAccess(req);
  const organizationToolId = await readOwnOrganizationToolId(prisma, req.orgContext.subOrganizationIds, req.body.organizationToolId);

  // Check for duplicate tool/username combination (excluding current record)
  const duplicateToolAccess = await prisma.toolAccesses.findFirst({
    where: {
      participantId: participantId,
      tool: tool,
      username: username,
      isActive: true,
      id: { not: toolAccessId }
    }
  });

  if (duplicateToolAccess) {
    throw new ConflictError('Another tool access with the same tool and username already exists');
  }

  const toolAccess = await prisma.toolAccesses.update({
    where: { id: toolAccessId },
    data: {
      tool,
      toolType: toolType || tool.toLowerCase(),
      toolUrl: toolUrl || null,
      toolDescription: toolDescription || null,
      username,
      accessCode,
      isActive: typeof isActive === 'boolean' ? isActive : existingToolAccess.isActive,
      organizationToolId: organizationToolId !== undefined ? organizationToolId : existingToolAccess.organizationToolId,
      updatedBy: req.orgContext.userId,
    }
  });

  return res.status(200).json({
    message: 'Tool access updated successfully',
    toolAccess
  });
}

async function deleteToolAccess(req, res) {
  const { toolAccessId } = await ownToolAccess(req);

  // Soft delete by setting isActive to false
  await prisma.toolAccesses.update({
    where: { id: toolAccessId },
    data: {
      isActive: false,
      updatedBy: req.orgContext.userId,
    }
  });

  return res.status(200).json({
    message: 'Tool access deleted successfully'
  });
}
