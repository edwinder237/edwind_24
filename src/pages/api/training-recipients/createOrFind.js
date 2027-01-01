/**
 * ============================================
 * POST /api/training-recipients/createOrFind
 * ============================================
 *
 * Creates a new training recipient or returns existing one.
 * Uses org scoping for proper sub-organization assignment.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { LONG, optional, text } from '../../../lib/api/accepts.js';
import { ValidationError } from '../../../lib/errors/index.js';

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
    notes
  } = req.body;

  if (!name.trim()) {
    throw new ValidationError('The name is missing');
  }

  // Check if training recipient already exists in this organization
  const existingRecipient = await req.db.training_recipients.findFirst({ where: { name: name.trim() } });

  if (existingRecipient) {
    return res.status(200).json({
      success: true,
      message: 'Training recipient already exists',
      trainingRecipient: existingRecipient,
      isNew: false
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
    createdBy: orgContext.userId
  } });

  return res.status(201).json({
    success: true,
    message: 'Training recipient created successfully',
    trainingRecipient: newRecipient,
    isNew: true
  });
  }
});
