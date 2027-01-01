import prisma from '../../../../lib/prisma';
import { createHandler } from '../../../../lib/api/createHandler';
import { text } from '../../../../lib/api/accepts.js';
import { ConflictError } from '../../../../lib/errors/index.js';
import {
  readParticipantId,
  requireParticipant,
  readOwnOrganizationToolId,
  readToolAccessFields,
  TOOL_ACCESS_ACCEPTS,
} from '../../../../lib/participants/toolAccessScope';

const query = { participantId: text('The participant\'s number') };

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query },
    POST: { query, body: TOOL_ACCESS_ACCEPTS }
  },
  GET: getToolAccesses,
  POST: createToolAccess
});

async function getToolAccesses(req, res) {
  const participantId = readParticipantId(req.query.participantId);

  // The participant must be the organisation's own
  await requireParticipant(prisma, req.orgContext.subOrganizationIds, participantId);

  const toolAccesses = await prisma.toolAccesses.findMany({
    where: {
      participantId: participantId,
      isActive: true
    },
    orderBy: {
      createdAt: 'desc'
    }
  });

  return res.status(200).json(toolAccesses);
}

async function createToolAccess(req, res) {
  const participantId = readParticipantId(req.query.participantId);
  // Strings of limited length; a link only http(s)
  const { tool, toolType, toolUrl, toolDescription, username, accessCode } = readToolAccessFields(req.body);

  // The participant and the organisation tool must be the organisation's own
  await requireParticipant(prisma, req.orgContext.subOrganizationIds, participantId);
  const organizationToolId = await readOwnOrganizationToolId(prisma, req.orgContext.subOrganizationIds, req.body.organizationToolId);

  // Check if tool access already exists for this participant and tool
  const existingToolAccess = await prisma.toolAccesses.findFirst({
    where: {
      participantId: participantId,
      tool: tool,
      username: username,
      isActive: true
    }
  });

  if (existingToolAccess) {
    throw new ConflictError('Tool access already exists for this participant and tool/username combination');
  }

  const toolAccess = await prisma.toolAccesses.create({
    data: {
      tool,
      toolType,
      toolUrl,
      toolDescription,
      username,
      accessCode,
      participantId,
      isActive: true,
      organizationToolId: organizationToolId ?? null,
      createdBy: req.orgContext.userId,
      updatedBy: req.orgContext.userId,
    }
  });

  return res.status(201).json({
    message: 'Tool access created successfully',
    toolAccess
  });
}
