import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { subOrgIdsOf, readId, requireCourse } from '../../../lib/learning/ownLearning';
import { createAuditLog, calculateFieldChanges, TRACKED_FIELDS } from '../../../lib/utils/auditLog';
import { signedInName } from '../../../lib/api/signedInPerson.js';
import { readAmount, requireDate } from '../../../lib/api/requestFields.js';

/*
 * The screens send a part of a course: the author dialog only the name. What isn't sent is undefined, and the
 * database leaves such a field as it is. What is sent empty (null or '') is emptied. The defaults of a new
 * course are for createCourse only.
 */
const isEmpty = (sent) => sent === null || sent === '';
const textOf = (sent) => (isEmpty(sent) ? null : sent);
/** Never empty: a course is published or it isn't */
const yesOrNo = (sent) => (isEmpty(sent) ? false : sent);

function wholeNumberOf(sent, what) {
  if (sent === undefined) return undefined;
  const amount = readAmount(sent, what);
  return amount === null ? null : Math.trunc(amount);
}

/** A form sends the dates that it didn't touch as they were saved: those need no check */
function dateOf(sent, saved, what) {
  if (sent === undefined || sent === saved?.toISOString()) return undefined;
  return isEmpty(sent) ? null : requireDate(sent, what);
}

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const {
      id,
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

    if (!title) {
      return res.status(400).json({
        success: false,
        message: 'Course ID and title are required',
      });
    }

    const courseId = readId(id, 'course');

    // The course must be the organisation's own
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    // Check if course exists
    const existingCourse = await prisma.courses.findUnique({
      where: { id: courseId },
    });

    if (!existingCourse) {
      return res.status(404).json({
        success: false,
        message: 'Course not found',
      });
    }

    // Update the course
    const course = await prisma.courses.update({
      where: { id: courseId },
      data: {
        title,
        translatedTitle: textOf(translatedTitle),
        summary: textOf(summary),
        language: textOf(language),
        deliveryMethod: textOf(deliveryMethod),
        level: textOf(level),
        courseCategory: textOf(courseCategory),
        courseStatus: textOf(courseStatus),
        CourseType: textOf(CourseType),
        targetAudience: textOf(targetAudience),
        maxParticipants: wholeNumberOf(maxParticipants, 'The number of participants'),
        code: textOf(code),
        version: version || undefined, // a course keeps its version
        tags: textOf(tags),
        accessRestrictions: textOf(accessRestrictions),
        certification: textOf(certification),
        resources: textOf(resources),
        goLiveDate: dateOf(goLiveDate, existingCourse.goLiveDate, 'The go-live date'),
        deadline: dateOf(deadline, existingCourse.deadline, 'The deadline'),
        published: yesOrNo(published),
        isMandatoryToAllRole: yesOrNo(isMandatoryToAllRole),
        backgroundImg: textOf(backgroundImg),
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
