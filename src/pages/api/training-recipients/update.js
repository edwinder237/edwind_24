/**
 * ============================================
 * PUT /api/training-recipients/update
 * ============================================
 *
 * Updates a training recipient with org scoping verification.
 * Verifies recipient belongs to user's organization before updating.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { LONG, STAYS, anyRecord, id, optional, text } from '../../../lib/api/accepts.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: id('The training recipient\'s number'),
        name: optional(text('The name'), { empty: STAYS }),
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
        status: optional(text('The status'), { empty: STAYS })
      }
    }
  },
  PUT: async (req, res) => {

  const { orgContext } = req;
  const {
    id: recipientId,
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
    img,
    status
  } = req.body;

  // If only updating status (for archive/activate), allow without name
  const isStatusOnlyUpdate = status && !name;

  if (!isStatusOnlyUpdate && !name?.trim()) {
    throw new ValidationError('The name is missing');
  }

  // Check if recipient exists and belongs to org
  const existingRecipient = await req.db.training_recipients.findUnique({
    where: { id: recipientId }
  });

  if (!existingRecipient) {
    throw new NotFoundError('Training recipient not found');
  }

  // Only check for duplicate name if we're updating the name
  if (name) {
    const duplicateCheck = await req.db.training_recipients.findFirst({
      where: {
        name: name.trim(),
        id: { not: recipientId }
      }
    });

    if (duplicateCheck) {
      return res.status(409).json({
        error: 'Training recipient with this name already exists'
      });
    }
  }

  // Build update data object - only include fields that are provided
  const updateData = {
    updatedBy: orgContext.userId,
    updatedAt: new Date()
  };

  // Only add fields if they're provided
  if (name) updateData.name = name.trim();
  if (description !== undefined) updateData.description = description;
  if (contactPerson !== undefined) updateData.contactPerson = contactPerson;
  if (email !== undefined) updateData.email = email;
  if (phone !== undefined) updateData.phone = phone;
  if (address !== undefined) updateData.address = address;
  if (website !== undefined) updateData.website = website;
  if (industry !== undefined) updateData.industry = industry;
  if (notes !== undefined) updateData.notes = notes;
  if (location !== undefined) updateData.location = location ? JSON.stringify(location) : null;
  if (img !== undefined) updateData.img = img;
  if (status !== undefined) updateData.status = status;

  // Update training recipient
  const updatedRecipient = await req.db.training_recipients.update({
    where: { id: recipientId },
    data: updateData,
    include: {
      sub_organization: {
        select: {
          id: true,
          title: true
        }
      }
    }
  });

  return res.status(200).json({
    success: true,
    message: 'Training recipient updated successfully',
    trainingRecipient: updatedRecipient
  });
  }
});
