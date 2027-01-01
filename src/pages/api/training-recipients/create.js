/**
 * ============================================
 * POST /api/training-recipients/create
 * ============================================
 *
 * Creates a new training recipient for the current organization.
 * Uses org scoping for proper sub-organization assignment.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { LONG, anyRecord, optional, text } from '../../../lib/api/accepts.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { getOrgSubscription, enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { canAccessFeature, RESOURCES } from '../../../lib/features/featureAccess';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        name: text('The name'),
        description: optional(text('The description', { max: LONG })),
        contactPerson: optional(text('The contact person')),
        email: optional(text('The email address')),
        phone: optional(text('The phone number')),
        address: optional(text('The address')),
        website: optional(text('The website')),
        industry: optional(text('The industry')),
        notes: optional(text('The notes', { max: LONG })),
        location: optional(anyRecord('The place')), // as the map gives it
        img: optional(text('The picture', { max: 1_000_000 })), // its address. An older one can be the picture itself
      }
    }
  },
  POST: async (req, res) => {

  const { orgContext } = req;
  const {
    name,
    description,
    contactPerson,
    email,
    phone,
    address,
    website,
    industry,
    notes,
    location,
    img
  } = req.body;

  if (!name.trim()) {
    throw new ValidationError('The name is missing');
  }

  // Check training recipients limit
  const limitCheck = await enforceResourceLimit(orgContext.organizationId, RESOURCES.TRAINING_RECIPIENTS);
  if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

  // Check training_recipients feature access
  const subscription = await getOrgSubscription(orgContext.organizationId);
  if (subscription) {
    const featureCheck = canAccessFeature({
      subscription,
      userClaims: orgContext,
      featureKey: 'training_recipients'
    });
    if (!featureCheck.canAccess) {
      return res.status(403).json({
        error: 'Feature not available',
        message: featureCheck.message || 'Training recipients management is not available on your current plan',
        reason: featureCheck.reason,
        requiredPlan: featureCheck.requiredPlan,
        currentPlan: featureCheck.currentPlan,
        upgradeUrl: '/upgrade'
      });
    }
  }

  // Check if training recipient already exists in this organization
  const existingRecipient = await req.db.training_recipients.findFirst({ where: { name: name.trim() } });

  if (existingRecipient) {
    return res.status(409).json({
      error: 'Training recipient with this name already exists'
    });
  }

  // Create new training recipient with automatic org scoping
  const newRecipient = await req.db.training_recipients.create({ data: {
    name: name.trim(),
    description: description || null,
    contactPerson: contactPerson || null,
    email: email || null,
    phone: phone || null,
    address: address || null,
    website: website || null,
    industry: industry || null,
    notes: notes || null,
    location: location ? JSON.stringify(location) : null,
    img: img || null,
    createdBy: orgContext.userId
  } });

  return res.status(201).json({
    success: true,
    message: 'Training recipient created successfully',
    trainingRecipient: newRecipient
  });
  }
});
