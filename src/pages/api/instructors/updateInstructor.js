/**
 * ============================================
 * PUT /api/instructors/updateInstructor
 * ============================================
 *
 * Updates an instructor's information.
 * FIXED: Previously updated any instructor without org validation.
 */

import { LONG, STAYS, id, listOf, number, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedFindUnique, scopedUpdate } from '../../../lib/prisma/scopedQueries.js';
import { withAddress } from '../../../lib/instructors/address.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: id('The instructor\'s number'),
        firstName: optional(text('The first name'), { empty: STAYS }),
        lastName: optional(text('The last name'), { empty: STAYS }),
        email: optional(text('The email'), { empty: STAYS }),
        phone: optional(text('The phone number')),
        bio: optional(text('The biography', { max: LONG })),
        expertise: optional(listOf('The list of expertise', text('An expertise')), { empty: STAYS }),
        instructorType: optional(text('The type of instructor'), { empty: STAYS }),
        status: optional(text('The status'), { empty: STAYS }),
        profileImage: optional(text('The picture', { max: LONG })),
        hourlyRate: optional(number('The hourly rate')),
      },
    },
  },
  PUT: async (req, res) => {
    const { orgContext } = req;
    const { id, firstName, lastName, email, phone, bio, expertise, instructorType, status, profileImage, hourlyRate } = req.body;

    // Verify instructor ownership
    const existingInstructor = await scopedFindUnique(orgContext, 'instructors', {
      where: { id }
    });

    if (!existingInstructor) {
      throw new NotFoundError('Instructor not found');
    }

    // What isn't sent is undefined, and stays as it is
    const updateData = {
      firstName,
      lastName,
      email,
      phone,
      bio,
      expertise,
      instructorType,
      status,
      profileImage,
      hourlyRate: hourlyRate === 0 ? null : hourlyRate,
      updatedBy: orgContext.userId,
      updatedAt: new Date()
    };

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
