import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { STAYS, id, optional, text } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';
import { verifyInstructor } from '../../../lib/calendar/eventLinks';

// The course must be the organisation's own
async function ownCourseId(req) {
  const { courseId } = req.query;
  await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);
  return courseId;
}

const getInstructors = async (req, res) => {
  const courseId = await ownCourseId(req);

  // Get course instructors
  const courseInstructors = await prisma.course_instructors.findMany({
    // Only the organisation's own instructors
    where: {
      courseId,
      instructor: { sub_organizationId: { in: subOrgIdsOf(req.orgContext) } }
    },
    include: {
      instructor: {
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
          availability: true
        }
      }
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
  await verifyInstructor(prisma, subOrgIdsOf(req.orgContext), instructorId);

  // Check if instructor already assigned to this course
  const existingAssignment = await prisma.course_instructors.findUnique({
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
  const courseInstructor = await prisma.course_instructors.create({
    data: {
      courseId,
      instructorId,
      role
    },
    include: {
      instructor: {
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
          availability: true
        }
      }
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

  const updatedInstructor = await prisma.course_instructors.update({
    where: {
      courseId_instructorId: {
        courseId,
        instructorId
      }
    },
    data: { role },
    include: {
      instructor: {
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
          availability: true
        }
      }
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

  await prisma.course_instructors.delete({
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
