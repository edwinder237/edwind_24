import prisma from '../../../../../lib/prisma';
import { createHandler } from '../../../../../lib/api/createHandler';
import { STAYS, id, optional, text, yesNo } from '../../../../../lib/api/accepts.js';
import { ConflictError } from '../../../../../lib/errors/index.js';
import {
  readParticipantId,
  requireParticipant,
  requireToolAccess,
  readOwnOrganizationToolId,
  readToolAccessFields,
  TOOL_ACCESS_ACCEPTS,
} from '../../../../../lib/participants/toolAccessScope';

const query = { participantId: text('The participant\'s number'), toolAccessId: id('The tool access\'s number') };

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: { query, body: { ...TOOL_ACCESS_ACCEPTS, isActive: optional(yesNo('Whether it is in use'), { empty: STAYS }) } },
    DELETE: { query }
  },
  PUT: updateToolAccess,
  DELETE: deleteToolAccess
});

// The participant must be the organisation's own, and the login that participant's
async function ownToolAccess(req) {
  const participantId = readParticipantId(req.query.participantId);
  const { toolAccessId } = req.query;
  await requireParticipant(prisma, req.orgContext.subOrganizationIds, participantId);
  const toolAccess = await requireToolAccess(prisma, participantId, toolAccessId);
  return { participantId, toolAccessId, toolAccess };
}

async function updateToolAccess(req, res) {
  const { participantId, toolAccessId, toolAccess: existingToolAccess } = await ownToolAccess(req);

  // Strings of limited length; a link only http(s). A value left as saved is kept as it is.
  const { tool, toolType, toolUrl, toolDescription, username, accessCode } = readToolAccessFields(req.body, existingToolAccess);
  const { isActive } = req.body;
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
      toolType,
      toolUrl,
      toolDescription,
      username,
      accessCode,
      isActive,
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
