/**
 * ============================================
 * /api/organization/sub-organizations/[id]
 * ============================================
 *
 * GET: Fetch single sub-organization details
 * PUT: Update sub-organization (title, description)
 * DELETE: Delete sub-organization
 */

import prisma from '../../../../lib/prisma';
import { createHandler } from '../../../../lib/api/createHandler';
import { id, optional, text } from '../../../../lib/api/accepts.js';
import { ValidationError, NotFoundError } from '../../../../lib/errors/index.js';
import { invalidateClaimsCache, warmClaimsCache } from '../../../../lib/auth/claimsCache.js';
import { logFailure } from '../../../../lib/errors/errorLog.js';
import { signInService } from '../../../../lib/auth/signInService.js';
import { textToSave } from '../../../../lib/api/partialUpdate.js';
import { holdSubOrganizations, leftIn, whatIsLeft } from '../../../../lib/organization/subOrganizationContents.js';

// Helper to verify sub-organization ownership
async function verifySubOrgOwnership(subOrgId, orgContext) {
  const existingSubOrg = await prisma.sub_organizations.findFirst({
    where: {
      id: subOrgId,
      organizationId: orgContext.organizationId
    }
  });

  if (!existingSubOrg) {
    throw new NotFoundError('Sub-organization not found');
  }

  return subOrgId;
}

async function handleGet(req, res) {
  const { id } = req.query;
  const { orgContext } = req;
  const subOrgId = await verifySubOrgOwnership(id, orgContext);

  const subOrganization = await prisma.sub_organizations.findUnique({
    where: { id: subOrgId },
    select: {
      id: true,
      title: true,
      description: true,
      organizationId: true,
      createdAt: true,
      lastUpdated: true,
      createdBy: true,
      _count: {
        select: {
          projects: true,
          instructors: true,
          users: true,
          courses: true,
          participant_roles: true,
          topics: true,
          training_recipients: true
        }
      }
    }
  });

  return res.status(200).json({
    success: true,
    subOrganization
  });
}

async function handleUpdate(req, res) {
  const { id } = req.query;
  const { orgContext } = req;
  const workosUserId = req.cookies.workos_user_id;
  const subOrgId = await verifySubOrgOwnership(id, orgContext);

  const { title, description } = req.body;

  if (!title.trim()) {
    throw new ValidationError('Title is required');
  }

  const subOrganization = await prisma.sub_organizations.update({
    where: { id: subOrgId },
    data: {
      title: title.trim(),
      description: textToSave(description && description.trim()), // null: emptied
      lastUpdated: new Date(),
      updatedby: workosUserId
    },
    select: {
      id: true,
      title: true,
      description: true,
      organizationId: true,
      lastUpdated: true,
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

  return res.status(200).json({
    success: true,
    subOrganization
  });
}

async function handleDelete(req, res) {
  const { id } = req.query;
  const { orgContext } = req;
  const workosUserId = req.cookies.workos_user_id;
  const subOrgId = await verifySubOrgOwnership(id, orgContext);

  // Looked at and deleted in one go: held, so that nothing is added to it in between
  const refused = (message, left) => ({ error: 'Cannot delete', message, ...left });
  const { title, refusal } = await prisma.$transaction(async (tx) => {
    const all = await holdSubOrganizations(tx, orgContext.organizationId);
    if (!all.some((one) => one.id === subOrgId)) throw new NotFoundError('Sub-organization not found'); // deleted meanwhile
    if (all.length <= 1) {
      return { refusal: refused('You must have at least one sub-organization. Create a new one before deleting this.') };
    }
    const left = await leftIn(tx, subOrgId);
    const message = whatIsLeft(left);
    if (message) return { refusal: refused(message, left) };
    return tx.sub_organizations.delete({ where: { id: subOrgId }, select: { title: true } });
  });
  if (refusal) return res.status(400).json(refusal);

  // Invalidate and warm claims cache so the deleted sub-org is removed from switcher
  if (workosUserId) {
    try {
      await invalidateClaimsCache(workosUserId);
      await warmClaimsCache(req, signInService());
    } catch (cacheError) {
      logFailure('Error refreshing claims cache:', cacheError, req);
      // Don't fail the request if cache refresh fails
    }
  }

  return res.status(200).json({
    success: true,
    message: `Sub-organization "${title}" has been deleted.`
  });
}

const query = { id: id('The sub-organization\'s number') };

export default createHandler({
  // Managing sub-organizations is for the organization's admins
  scope: 'admin',
  accepts: {
    GET: { query },
    PUT: { query, body: { title: text('The title'), description: optional(text('The description')) } },
    DELETE: { query }
  },
  GET: handleGet,
  PUT: handleUpdate,
  DELETE: handleDelete
});
