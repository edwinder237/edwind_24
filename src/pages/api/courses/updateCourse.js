import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';
import { createAuditLog, calculateFieldChanges, TRACKED_FIELDS } from '../../../lib/utils/auditLog';
import { signedInName } from '../../../lib/api/signedInPerson.js';
import { LONG, STAYS, day, id, number, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { NotFoundError, ValidationError } from '../../../lib/errors/index.js';

/** A form sends the dates that it didn't touch as they were saved: only a changed one is asked for its year */
function changedDay(sent, saved, what) {
  if (sent && sent.getTime() !== saved?.getTime() && !/^20/.test(sent.toISOString())) throw new ValidationError(`${what} can't be read`);
  return sent;
}

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: id('The course\'s number'),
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
        version: optional(text('The version'), { empty: STAYS }),
        tags: optional(text('The tags', { max: LONG })),
        accessRestrictions: optional(text('The access restrictions', { max: LONG })),
        certification: optional(text('The certification', { max: LONG })),
        resources: optional(text('The resources', { max: LONG })),
        goLiveDate: optional(day('The go-live date', { anyYear: true })),
        deadline: optional(day('The deadline', { anyYear: true })),
        published: optional(yesNo('Published'), { empty: false }),
        isMandatoryToAllRole: optional(yesNo('Mandatory for every role'), { empty: false }),
        // Could hold the picture itself: as long as a request can be
        backgroundImg: optional(text('The picture', { max: 1_000_000 })),
        authorName: optional(text('The author\'s name')),
      },
    },
  },
  PUT: async (req, res) => {
    const {
      id: courseId,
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
      version,
      tags,
      accessRestrictions,
      certification,
      resources,
      goLiveDate,
      deadline,
      published,
      isMandatoryToAllRole,
      backgroundImg,
      authorName,
    } = req.body;

    // The course must be the organisation's own
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    // Check if course exists
    const existingCourse = await prisma.courses.findUnique({
      where: { id: courseId },
    });

    if (!existingCourse) throw new NotFoundError('Course not found');

    // Update the course
    const course = await prisma.courses.update({
      where: { id: courseId },
      data: {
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
        version,
        tags,
        accessRestrictions,
        certification,
        resources,
        goLiveDate: changedDay(goLiveDate, existingCourse.goLiveDate, 'The go-live date'),
        deadline: changedDay(deadline, existingCourse.deadline, 'The deadline'),
        published,
        isMandatoryToAllRole,
        backgroundImg,
        authorName,
        lastUpdated: new Date(),
      },
    });

    // Fetch the updated course with additional info
    const fullCourse = await prisma.courses.findUnique({
      where: { id: courseId },
      include: {
        modules: true,
        course_tags: true,
      },
    });

    // Calculate field changes and log audit entry
    const fieldChanges = calculateFieldChanges(existingCourse, course, TRACKED_FIELDS.course);
    await createAuditLog(prisma, {
      courseId,
      entityType: 'course',
      entityId: courseId,
      actionType: 'update',
      fieldChanges,
      metadata: { title: course.title },
      changedBy: req.orgContext.userId,
      changedByName: await signedInName(req),
    });

    res.status(200).json({
      success: true,
      message: 'Course updated successfully',
      course: fullCourse,
    });
  }
});
