/**
 * ============================================
 * PUT /api/curriculums/updateCurriculum
 * ============================================
 *
 * Updates an existing curriculum.
 * FIXED: Previously updated any curriculum without org validation.
 *
 * Body:
 * - id (required): Curriculum ID
 * - name (required): Curriculum name
 * - description: Curriculum description
 * - selectedCourses: Array of course IDs, in their order. Not sent: the courses stay as they are
 * - selectedTopicIds: Array of topic IDs. Not sent: the topics stay as they are
 *
 * Response:
 * {
 *   success: true,
 *   curriculum: {...}
 * }
 */

import { calculateCourseDurationFromModules } from '../../../utils/durationCalculations';
import { LONG, STAYS, id, listOf, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';
import { readOwnCourseIds, readOwnTopicIds, courseForAnswer } from '../../../lib/learning/ownLists';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: id('The curriculum\'s number'),
        name: text('The name'),
        description: optional(text('The description', { max: LONG })),
        selectedCourses: optional(listOf('The list of courses', id('a course\'s number')), { empty: STAYS }),
        selectedTopicIds: optional(listOf('The list of topics', id('a topic\'s number')), { empty: STAYS }),
      },
    },
  },
  PUT: async (req, res) => {
    const { orgContext } = req;

    const { id: curriculumId, name, description, selectedCourses, selectedTopicIds } = req.body;

    // Verify curriculum ownership
    const curriculum = await req.db.curriculums.findUnique({ where: { id: curriculumId }, select: { id: true } });
    if (!curriculum) {
      throw new NotFoundError('Curriculum not found');
    }

    // Every course and topic must be the organisation's own, before anything is changed
    const ownIds = subOrgIdsOf(orgContext);
    const linkedCourses = await req.db.curriculum_courses.findMany({ where: { curriculumId }, select: { courseId: true } });
    // An empty list doesn't take the last courses away. Where there are none it says so, and the rest is saved
    if (selectedCourses?.length === 0 && linkedCourses.length > 0) {
      throw new ValidationError('Choose at least one course');
    }
    const courseIds = selectedCourses && await readOwnCourseIds(req.db, selectedCourses, linkedCourses.map((link) => link.courseId));
    const topicIds = selectedTopicIds && await readOwnTopicIds(req.db, selectedTopicIds);

    // Basic info, course links and topic links change together: if a step
    // fails, the curriculum keeps its old links
    await req.db.$transaction(async (db) => {
      await db.curriculums.update({
        where: { id: curriculumId },
        data: {
          title: name,
          description,
          updatedAt: new Date()
        }
      });

      // Replace the course relationships if provided
      if (courseIds !== undefined) {
        await db.curriculum_courses.deleteMany({
          where: { curriculumId }
        });
        // One statement per list, in the list's order, so a long list stays
        // well inside the transaction's time limit. Not through req.db, which refuses a course of another
        // organization: one that was linked before stays linked. The others are checked above
        if (courseIds.length > 0) {
          await db.$raw.curriculum_courses.createMany({
            data: courseIds.map((courseId) => ({ curriculumId, courseId }))
          });
        }
      }

      // Replace the topic relationships if provided
      if (topicIds !== undefined) {
        await db.curriculum_topics.deleteMany({
          where: { curriculumId }
        });
        if (topicIds.length > 0) {
          await db.curriculum_topics.createMany({
            data: topicIds.map((topicId) => ({ curriculumId, topicId }))
          });
        }
      }
    });

    // Every link to a course, also to a kept one of another organization: req.db would leave that one out
    const links = await req.db.$raw.curriculum_courses.findMany({
      where: { curriculumId },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            summary: true,
            level: true,
            courseStatus: true,
            sub_organizationId: true,
            modules: { include: { activities: { select: { duration: true } } } }
          }
        }
      }
    });
    const fullCurriculum = await req.db.curriculums.findUnique({
      where: { id: curriculumId },
      include: {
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

    // A kept course of another organisation is answered by its id only
    const courses = links.map((cc) => courseForAnswer(cc.course, ownIds));

    const formattedCurriculum = {
      ...fullCurriculum,
      curriculum_courses: links.map((cc, i) => ({ ...cc, course: courses[i] })),
      courses,
      topics: fullCurriculum.curriculum_topics.map(ct => ct.topic),
      topicCount: fullCurriculum.curriculum_topics.length,
      courseCount: links.length,
      totalDuration: courses.reduce((sum, course) => {
        return sum + calculateCourseDurationFromModules(course.modules);
      }, 0)
    };

    res.status(200).json({
      success: true,
      message: 'Curriculum updated successfully',
      curriculum: formattedCurriculum
    });
  }
});
