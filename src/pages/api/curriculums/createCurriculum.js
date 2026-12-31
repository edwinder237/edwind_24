/**
 * ============================================
 * POST /api/curriculums/createCurriculum
 * ============================================
 *
 * Creates a new curriculum for the current organization.
 * FIXED: Previously created curriculums without org scoping.
 *
 * Body:
 * - name (required): Curriculum name
 * - description: Curriculum description
 * - selectedCourses (required): Array of course IDs
 *
 * Response:
 * {
 *   success: true,
 *   curriculum: {...}
 * }
 */

import prisma from '../../../lib/prisma';
import { calculateCourseDurationFromModules } from '../../../utils/durationCalculations';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrganizationForNew } from '../../../lib/prisma/tenancy.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';
import { readOwnCourseIds, readOwnTopicIds } from '../../../lib/learning/ownLists';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { orgContext } = req;

    const { name, description, difficulty, estimatedDuration, selectedCourses, selectedTopicIds } = req.body || {};

    if (!name || !selectedCourses || selectedCourses.length === 0) {
      throw new ValidationError('Name and at least one course are required');
    }

    // Every course and topic must be the organisation's own, before anything is saved
    const ownIds = subOrgIdsOf(orgContext);
    const courseIds = await readOwnCourseIds(prisma, ownIds, selectedCourses);
    const topicIds = selectedTopicIds ? await readOwnTopicIds(prisma, ownIds, selectedTopicIds) : [];

    // Check curriculum limit
    const limitCheck = await enforceResourceLimit(orgContext.organizationId, RESOURCES.CURRICULUMS);
    if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

    // The curriculum and its links are created together: all or nothing.
    if (ownIds.length === 0) {
      throw new ValidationError('No sub-organizations available');
    }
    const curriculum = await prisma.$transaction(async (tx) => {
      const created = await tx.curriculums.create({
        data: {
          title: name,
          description: description || null,
          sub_organizationId: subOrganizationForNew(orgContext)
        }
      });
      // One statement per list, in the list's order, so a long list stays
      // well inside the transaction's time limit
      await tx.curriculum_courses.createMany({
        data: courseIds.map((courseId) => ({ curriculumId: created.id, courseId }))
      });
      if (topicIds.length > 0) {
        await tx.curriculum_topics.createMany({
          data: topicIds.map((topicId) => ({ curriculumId: created.id, topicId }))
        });
      }
      return created;
    });

    const fullCurriculum = await prisma.curriculums.findUnique({
      where: { id: curriculum.id },
      include: {
        curriculum_courses: {
          include: {
            course: {
              select: {
                id: true,
                title: true,
                summary: true,
                level: true,
                modules: {
                  include: {
                    activities: {
                      select: {
                        duration: true
                      }
                    }
                  }
                }
              }
            }
          }
        },
        curriculum_topics: {
          include: {
            topic: {
              select: {
                id: true,
                title: true,
                color: true,
                icon: true
              }
            }
          }
        }
      }
    });

    res.status(201).json({
      success: true,
      message: 'Curriculum created successfully',
      curriculum: {
        ...fullCurriculum,
        difficulty,
        estimatedDuration: parseInt(estimatedDuration) || null,
        courses: fullCurriculum.curriculum_courses.map(cc => cc.course),
        topics: fullCurriculum.curriculum_topics.map(ct => ct.topic),
        topicCount: fullCurriculum.curriculum_topics.length
      }
    });
  }
});