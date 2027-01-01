/**
 * ============================================
 * POST /api/instructors/createInstructor
 * ============================================
 *
 * Creates a new instructor for the current organization.
 * FIXED: Previously required manual sub_organizationId, now auto-scoped.
 *
 * Body:
 * - firstName (required)
 * - lastName (required)
 * - email (required)
 * - phone, bio, expertise, instructorType, status, profileImage, hourlyRate (optional)
 *
 * Response:
 * {
 *   success: true,
 *   instructor: {...}
 * }
 */

import { LONG, STAYS, listOf, number, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { scopedCreate } from '../../../lib/prisma/scopedQueries.js';
import { withAddress } from '../../../lib/instructors/address.js';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        firstName: text('The first name'),
        lastName: text('The last name'),
        email: text('The email'),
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
  POST: async (req, res) => {
    const { orgContext } = req;
    const {
      firstName,
      lastName,
      email,
      phone,
      bio,
      expertise = [],
      instructorType,
      status,
      profileImage,
      hourlyRate
    } = req.body;

    // Check instructor limit
    const limitCheck = await enforceResourceLimit(orgContext.organizationId, RESOURCES.INSTRUCTORS);
    if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

    // Create instructor with automatic org scoping
    const instructor = await withAddress(() => scopedCreate(orgContext, 'instructors', {
      firstName,
      lastName,
      email,
      phone,
      bio,
      expertise,
      instructorType,
      status,
      profileImage,
      hourlyRate: hourlyRate || null,
      createdBy: orgContext.userId,
      updatedBy: orgContext.userId
    }, {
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

    res.status(201).json({
      success: true,
      message: 'Instructor created successfully',
      data: instructor,
      instructor: instructor // Keep both for backward compatibility
    });
  }
});
