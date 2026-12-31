/**
 * ============================================
 * PUT /api/instructors/updateInstructor
 * ============================================
 *
 * Updates an instructor's information.
 * FIXED: Previously updated any instructor without org validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { readAmount, requireId } from '../../../lib/api/requestFields.js';
import { scopedFindUnique, scopedUpdate } from '../../../lib/prisma/scopedQueries.js';
import { withAddress } from '../../../lib/instructors/address.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const { orgContext } = req;
    const id = requireId(req.body.id, 'The instructor\'s number');
    const {
      firstName,
      lastName,
      email,
      phone,
      bio,
      expertise,
      instructorType,
      status,
      profileImage,
      qualifications,
      hourlyRate,
      availability
    } = req.body;

    // Verify instructor ownership
    const existingInstructor = await scopedFindUnique(orgContext, 'instructors', {
      where: { id }
    });

    if (!existingInstructor) {
      throw new NotFoundError('Instructor not found');
    }

    const updateData = {
      updatedBy: orgContext.userId,
      updatedAt: new Date()
    };

    // Only update fields that are provided
    if (firstName !== undefined) updateData.firstName = firstName;
    if (lastName !== undefined) updateData.lastName = lastName;
    if (email !== undefined) updateData.email = email;
    if (phone !== undefined) updateData.phone = phone;
    if (bio !== undefined) updateData.bio = bio;
    if (expertise !== undefined) updateData.expertise = expertise;
    if (instructorType !== undefined) updateData.instructorType = instructorType;
    if (status !== undefined) updateData.status = status;
    if (profileImage !== undefined) updateData.profileImage = profileImage;
    if (qualifications !== undefined) updateData.qualifications = qualifications;
    if (hourlyRate !== undefined) updateData.hourlyRate = readAmount(hourlyRate, 'The hourly rate') || null;
    if (availability !== undefined) updateData.availability = availability;

    const instructor = await withAddress(() => scopedUpdate(orgContext, 'instructors', {
      where: { id },
      data: updateData,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        bio: true,
        expertise: true,
        instructorType: true,
        status: true,
        profileImage: true,
        qualifications: true,
        hourlyRate: true,
        availability: true,
        sub_organizationId: true,
        createdAt: true,
        updatedAt: true
      }
    }));

    res.status(200).json({
      success: true,
      message: 'Instructor updated successfully',
      data: instructor
    });
  }
});
