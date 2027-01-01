/**
 * ============================================
 * POST /api/organization/sub-organizations/create
 * ============================================
 *
 * Creates a new sub-organization for the current organization.
 *
 * Request Body:
 * {
 *   title: "Sub-Organization Name",
 *   description: "Optional description"
 * }
 *
 * Response:
 * {
 *   success: true,
 *   subOrganization: {...}
 * }
 */

import prisma from '../../../../lib/prisma';
import { createHandler } from '../../../../lib/api/createHandler';
import { optional, text } from '../../../../lib/api/accepts.js';
import { ValidationError } from '../../../../lib/errors/index.js';
import { invalidateClaimsCache, warmClaimsCache } from '../../../../lib/auth/claimsCache.js';
import { enforceResourceLimit } from '../../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../../lib/features/featureAccess';
import { logFailure } from '../../../../lib/errors/errorLog.js';
import { signInService } from '../../../../lib/auth/signInService.js';

export default createHandler({
  // Managing sub-organizations is for the organization's admins
  scope: 'admin',
  accepts: { POST: { body: { title: text('The title'), description: optional(text('The description')) } } },
  POST: async (req, res) => {

  const { orgContext } = req;
  const { title, description } = req.body;
  const workosUserId = req.cookies.workos_user_id;

  // Validate required fields
  if (!title.trim()) {
    throw new ValidationError('Title is required');
  }

  // Check sub-organization limit
  const limitCheck = await enforceResourceLimit(orgContext.organizationId, RESOURCES.SUB_ORGANIZATIONS);
  if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

  // Create the sub-organization
  const subOrganization = await prisma.sub_organizations.create({
    data: {
      title: title.trim(),
      description: description?.trim() || null,
      organizationId: orgContext.organizationId,
      createdBy: workosUserId,
      updatedby: workosUserId
    },
    select: {
      id: true,
      title: true,
      description: true,
      organizationId: true,
      createdAt: true,
      _count: {
        select: {
          projects: true,
          instructors: true,
          users: true,
          courses: true
        }
      }
    }
  });

  // Invalidate and warm claims cache so the new sub-org appears in switcher
  if (workosUserId) {
    try {
      await invalidateClaimsCache(workosUserId);
      await warmClaimsCache(req, signInService());
    } catch (cacheError) {
      logFailure('Error refreshing claims cache:', cacheError, req);
      // Don't fail the request if cache refresh fails
    }
  }

  return res.status(201).json({
    success: true,
    subOrganization
  });
  }
});
