import { createHandler } from '../../../lib/api/createHandler';
import { STAYS, id, optional, text } from '../../../lib/api/accepts.js';
import { requireCourse } from '../../../lib/learning/ownLearning';
import { verifyInstructor } from '../../../lib/calendar/eventLinks';

const INSTRUCTOR_FIELDS = Object.fromEntries(['id', 'firstName', 'lastName', 'email', 'phone', 'bio', 'expertise', 'instructorType',
  'status', 'profileImage', 'qualifications', 'hourlyRate', 'availability'].map((field) => [field, true]));

// The course must be the organisation's own
async function ownCourseId(req) {
  const { courseId } = req.query;
  await requireCourse(req.db, courseId);
  return courseId;
}

const getInstructors = async (req, res) => {
  const courseId = await ownCourseId(req);

  // Get course instructors
  const courseInstructors = await req.db.course_instructors.findMany({
    where: { courseId },
    include: {
      instructor: { select: INSTRUCTOR_FIELDS }
    },
    orderBy: {
      createdAt: 'asc'
    }
  });

  res.status(200).json({
    success: true,
    instructors: courseInstructors
  });
};

const addInstructor = async (req, res) => {
  const courseId = await ownCourseId(req);

  const { instructorId, role } = req.body;

  // The instructor must be the organisation's own
  await verifyInstructor(req.db, instructorId);

  // Check if instructor already assigned to this course
  const existingAssignment = await req.db.course_instructors.findUnique({
    where: {
      courseId_instructorId: {
        courseId,
        instructorId
      }
    }
  });

  if (existingAssignment) {
    const reason = 'Instructor is already assigned to this course';
    return res.status(400).json({ success: false, error: reason, message: reason });
  }

  // Add instructor to course
  const courseInstructor = await req.db.course_instructors.create({
    data: {
      courseId,
      instructorId,
      role
    },
    include: {
      instructor: { select: INSTRUCTOR_FIELDS }
    }
  });

  res.status(201).json({
    success: true,
    message: 'Instructor added to course successfully',
    courseInstructor
  });
};

const updateInstructorRole = async (req, res) => {
  const courseId = await ownCourseId(req);

  const { instructorId, role } = req.body;

  const updatedInstructor = await req.db.course_instructors.update({
    where: {
      courseId_instructorId: {
        courseId,
        instructorId
      }
    },
    data: { role },
    include: {
      instructor: { select: INSTRUCTOR_FIELDS }
    }
  });

  res.status(200).json({
    success: true,
    message: 'Instructor role updated successfully',
    courseInstructor: updatedInstructor
  });
};

const removeInstructor = async (req, res) => {
  const courseId = await ownCourseId(req);

  const { instructorId } = req.body;

  await req.db.course_instructors.delete({
    where: {
      courseId_instructorId: {
        courseId,
        instructorId
      }
    }
  });

  res.status(200).json({
    success: true,
    message: 'Instructor removed from course successfully'
  });
};

const QUERY = { courseId: id('The course\'s number') };
const INSTRUCTOR = { instructorId: id('The instructor\'s number') };

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: QUERY },
    POST: { query: QUERY, body: { ...INSTRUCTOR, role: optional(text('The role'), { empty: STAYS }) } },
    PUT: { query: QUERY, body: { ...INSTRUCTOR, role: text('The role') } },
    DELETE: { query: QUERY, body: INSTRUCTOR },
  },
  GET: getInstructors,
  POST: addInstructor,
  PUT: updateInstructorRole,
  DELETE: removeInstructor
});
