import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, requireCourse } from '../../../lib/learning/ownLearning';
import { verifyInstructor } from '../../../lib/calendar/eventLinks';

// The course must be the organisation's own
async function ownCourseId(req) {
  const courseId = readId(req.query.courseId, 'course');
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

  const { role = 'main' } = req.body || {};
  const instructorId = readId(req.body?.instructorId, 'instructor');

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
    return res.status(400).json({
      success: false,
      message: 'Instructor is already assigned to this course'
    });
  }

  // Add instructor to course
  const courseInstructor = await prisma.course_instructors.create({
    data: {
      courseId,
      instructorId,
      role: role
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

  const { role } = req.body || {};
  const instructorId = readId(req.body?.instructorId, 'instructor');

  if (!role || typeof role !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Instructor ID and role are required'
    });
  }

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

  const instructorId = readId(req.body?.instructorId, 'instructor');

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

export default createHandler({
  scope: 'org',
  GET: getInstructors,
  POST: addInstructor,
  PUT: updateInstructorRole,
  DELETE: removeInstructor
});
