import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrganizationForNew } from '../../../lib/prisma/tenancy.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { LONG, day, number, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { signedInName } from '../../../lib/api/signedInPerson.js';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        title: text('The title'),
        translatedTitle: optional(text('The translated title')),
        summary: optional(text('The summary', { max: LONG })),
        language: optional(text('The language')),
        deliveryMethod: optional(text('The delivery method')),
        level: optional(text('The level')),
        courseCategory: optional(text('The category')),
        courseStatus: optional(text('The status')),
        CourseType: optional(text('The type')),
        targetAudience: optional(text('The target audience', { max: LONG })),
        maxParticipants: optional(number('The number of participants', { whole: true })),
        code: optional(text('The code')),
        tags: optional(text('The tags', { max: LONG })),
        accessRestrictions: optional(text('The access restrictions', { max: LONG })),
        certification: optional(text('The certification', { max: LONG })),
        resources: optional(text('The resources', { max: LONG })),
        goLiveDate: optional(day('The go-live date')),
        deadline: optional(day('The deadline')),
        published: optional(yesNo('Published'), { empty: false }),
        isMandatoryToAllRole: optional(yesNo('Mandatory for every role'), { empty: false }),
        // Could hold the picture itself: as long as a request can be
        backgroundImg: optional(text('The picture', { max: 1_000_000 })),
        authorName: optional(text('The author\'s name')),
      },
    },
  },
  POST: async (req, res) => {
    const { orgContext } = req;

    const {
      title,
      translatedTitle,
      summary,
      language,
      deliveryMethod,
      level,
      courseCategory,
      courseStatus,
      CourseType,
      targetAudience,
      maxParticipants,
      code,
      tags,
      accessRestrictions,
      certification,
      resources,
      goLiveDate,
      deadline,
      published,
      isMandatoryToAllRole,
      backgroundImg,
      authorName
    } = req.body;

    const sub_organizationId = subOrganizationForNew(orgContext);

    if (!sub_organizationId) {
      throw new ValidationError('Unable to determine sub-organization. Please refresh and try again.');
    }

    // Check course limit
    const limitCheck = await enforceResourceLimit(orgContext.organizationId, RESOURCES.COURSES);
    if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

    // Create the course
    const course = await prisma.courses.create({
      data: {
        title,
        translatedTitle,
        summary,
        language: language ?? 'english',
        deliveryMethod,
        level,
        courseCategory,
        courseStatus: courseStatus ?? 'draft',
        CourseType,
        targetAudience,
        maxParticipants: maxParticipants || null,
        code,
        tags,
        accessRestrictions,
        certification,
        resources,
        goLiveDate,
        deadline,
        published: published ?? false,
        isMandatoryToAllRole,
        backgroundImg,
        createdBy: orgContext.userId,
        authorName: authorName || await signedInName(req),
        sub_organizationId,
        version: '1.0.0'
      }
    });

    // Fetch the created course with additional info
    const fullCourse = await prisma.courses.findUnique({
      where: { id: course.id },
      include: {
        modules: true,
        course_tags: true
      }
    });

    res.status(201).json({
      success: true,
      message: 'Course created successfully',
      course: fullCourse,
      courseId: course.id
    });
  }
});
