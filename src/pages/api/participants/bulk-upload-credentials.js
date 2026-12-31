/**
 * ============================================
 * POST /api/participants/bulk-upload-credentials
 * ============================================
 *
 * Bulk creates tool access credentials for existing project participants.
 * Matches participants by email (primary) or externalId (fallback).
 * Skips duplicates where tool+username already exists for a participant.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
  const { orgContext } = req;
    const { projectId, credentials } = req.body;

    if (!credentials || !Array.isArray(credentials) || credentials.length === 0) {
      throw new ValidationError('Credentials array is required');
    }

    if (!projectId) {
      throw new ValidationError('Project ID is required');
    }

    // Verify project ownership via org scope
    const project = await scopedFindUnique(orgContext, 'projects', {
      where: { id: parseInt(projectId) },
      select: {
        id: true,
        sub_organizationId: true
      }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    // Collect unique toolIds from credentials and fetch matching org tools
    const toolIds = [...new Set(credentials.map(c => c.toolId).filter(Boolean))];
    const orgToolMap = new Map();
    if (toolIds.length > 0) {
      const orgTools = await prisma.organization_tools.findMany({
        where: {
          id: { in: toolIds },
          sub_organizationId: project.sub_organizationId,
          isActive: true
        }
      });
      orgTools.forEach(t => orgToolMap.set(t.id, t));
    }

    // Get all active project participants with emails and externalIds for matching
    const projectParticipants = await prisma.project_participants.findMany({
      where: { projectId: parseInt(projectId), status: 'active' },
      include: {
        participant: {
          select: { id: true, email: true, externalId: true, firstName: true, lastName: true }
        }
      }
    });

    // Build lookup maps: email -> participantId, externalId -> participantId
    const emailToParticipant = new Map();
    const externalIdToParticipant = new Map();
    projectParticipants.forEach(pp => {
      const email = pp.participant?.email?.toLowerCase().trim();
      if (email) emailToParticipant.set(email, pp.participant.id);

      const extId = pp.participant?.externalId?.trim();
      if (extId) externalIdToParticipant.set(extId, pp.participant.id);
    });

    // Process credentials in batches
    const created = [];
    const skipped = [];
    const errors = [];
    const batchSize = 10;

    for (let i = 0; i < credentials.length; i += batchSize) {
      const batch = credentials.slice(i, i + batchSize);

      try {
        const batchResult = await prisma.$transaction(async (tx) => {
          const batchCreated = [];
          const batchSkipped = [];
          const batchErrors = [];

          for (const cred of batch) {
            try {
              // Match participant by email (primary) or externalId (fallback)
              const email = cred.email?.toLowerCase().trim();
              const extId = cred.externalId?.trim();
              let participantId = email ? emailToParticipant.get(email) : null;

              if (!participantId && extId) {
                participantId = externalIdToParticipant.get(extId);
              }

              if (!participantId) {
                batchErrors.push({
                  email: cred.email || cred.externalId || 'unknown',
                  error: 'No matching participant found in this project'
                });
                continue;
              }

              // Resolve tool from toolId or fall back to direct tool name
              let toolName = cred.tool || null;
              let toolType = cred.toolType || null;
              let toolUrl = cred.toolUrl || null;
              let toolDescription = cred.toolDescription || null;
              let organizationToolId = null;

              if (cred.toolId) {
                const orgTool = orgToolMap.get(cred.toolId);
                if (!orgTool) {
                  batchErrors.push({
                    email: cred.email || cred.externalId || 'unknown',
                    error: `Tool template with ID ${cred.toolId} not found`
                  });
                  continue;
                }
                toolName = orgTool.name;
                toolType = orgTool.toolType;
                toolUrl = orgTool.toolUrl;
                toolDescription = orgTool.toolDescription;
                organizationToolId = orgTool.id;
              }

              if (!toolName || !cred.username || !cred.accessCode) {
                batchErrors.push({
                  email: cred.email || cred.externalId || 'unknown',
                  error: 'Missing required fields (toolId, username, accessCode)'
                });
                continue;
              }

              // Check for existing duplicate (same tool + username for this participant)
              const existing = await tx.toolAccesses.findFirst({
                where: {
                  participantId,
                  tool: toolName,
                  username: cred.username,
                  isActive: true
                }
              });

              if (existing) {
                batchSkipped.push({
                  email: cred.email || '',
                  tool: toolName,
                  username: cred.username,
                  reason: 'Tool access already exists for this participant'
                });
                continue;
              }

              // Create new tool access
              await tx.toolAccesses.create({
                data: {
                  tool: toolName,
                  toolType: toolType || toolName.toLowerCase(),
                  toolUrl: toolUrl || null,
                  toolDescription: toolDescription || null,
                  username: cred.username,
                  accessCode: cred.accessCode,
                  participantId,
                  organizationToolId,
                  isActive: true,
                  createdBy: 'csv-credential-upload',
                  updatedBy: 'csv-credential-upload'
                }
              });

              batchCreated.push({
                email: cred.email || '',
                tool: toolName,
                username: cred.username,
                participantId
              });

            } catch (err) {
              // The code only: a database error can repeat the values, here an access code
              console.error('Error saving a credential:', err.code || err.name);
              batchErrors.push({
                email: cred.email || cred.externalId || 'unknown',
                error: 'This credential could not be saved. Check the row and try again.'
              });
            }
          }

          return { batchCreated, batchSkipped, batchErrors };
        }, {
          timeout: 30000
        });

        created.push(...batchResult.batchCreated);
        skipped.push(...batchResult.batchSkipped);
        errors.push(...batchResult.batchErrors);

      } catch (batchError) {
        logFailure('Error processing credential batch:', batchError, req);
        batch.forEach(cred => {
          errors.push({
            email: cred.email || cred.externalId || 'unknown',
            error: 'This group of credentials could not be saved. Try again.'
          });
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: `Successfully processed ${created.length} credentials`,
      data: {
        created,
        skipped,
        errors,
        summary: {
          total: credentials.length,
          created: created.length,
          skipped: skipped.length,
          failed: errors.length
        }
      }
    });
  }
});
