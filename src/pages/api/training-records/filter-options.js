import { id, optional } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';

/** The report's people filter: a person's name, and the department shown under it (issue #209) */
export const PERSON_SHOWN = Object.freeze({ id: true, firstName: true, lastName: true, derpartement: true });

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { projectId: optional(id('The project\'s number')) } } },
  GET: async (req, res) => {
    const { projectId } = req.query;

    // All filter options together. req.db keeps each of them to the signed-in organization
    const [courses, participants, instructors, trainingRecipients, topics, projects, assessments] = await Promise.all([
      // Courses
      req.db.courses.findMany({
        where: { isActive: true },
        select: {
          id: true,
          title: true,
          duration: true,
          course_topics: {
            include: {
              topic: true
            }
          }
        },
        orderBy: {
          title: 'asc'
        }
      }),

      // Participants
      req.db.participants.findMany({
        where: projectId ? { projects: { some: { projectId } } } : {},
        // Only what the filter shows of a person: the name, and the department under it
        select: PERSON_SHOWN,
        orderBy: [
          { firstName: 'asc' },
          { lastName: 'asc' }
        ]
      }),

      // Instructors
      req.db.instructors.findMany({
        where: {
          status: 'active'
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          expertise: true,
          instructorType: true
        },
        orderBy: [
          { firstName: 'asc' },
          { lastName: 'asc' }
        ]
      }),

      // Training Recipients
      req.db.training_recipients.findMany({
        select: {
          id: true,
          name: true,
          description: true,
          industry: true
        },
        orderBy: {
          name: 'asc'
        }
      }),

      // Topics
      req.db.topics.findMany({
        where: {
          isActive: true
        },
        select: {
          id: true,
          title: true,
          description: true,
          color: true,
          icon: true
        },
        orderBy: {
          title: 'asc'
        }
      }),

      // Projects
      req.db.projects.findMany({
        select: {
          id: true,
          title: true,
          summary: true,
          projectStatus: true
        },
        orderBy: {
          title: 'asc'
        }
      }),

      // Assessments
      req.db.course_assessments.findMany({
        where: {
          isActive: true,
          course: { isActive: true }
        },
        include: {
          course: {
            select: {
              id: true,
              title: true,
              cuid: true
            }
          }
        },
        orderBy: {
          title: 'asc'
        }
      })
    ]);

    // Transform data for frontend
    const filterOptions = {
      courses: courses.map(course => ({
        id: course.id,
        name: course.title,
        duration: course.duration,
        topics: course.course_topics.map(ct => ct.topic.title)
      })),

      participants: participants.map(participant => ({
        id: participant.id,
        firstName: participant.firstName,
        lastName: participant.lastName,
        department: participant.derpartement
      })),

      instructors: instructors.map(instructor => ({
        id: instructor.id,
        name: `${instructor.firstName} ${instructor.lastName}`,
        specialization: instructor.expertise?.join(', ') || 'General',
        instructorType: instructor.instructorType
      })),

      trainingRecipients: trainingRecipients.map(recipient => ({
        id: recipient.id,
        name: recipient.name,
        description: recipient.description,
        industry: recipient.industry
      })),

      topics: topics.map(topic => ({
        id: topic.id,
        title: topic.title,
        description: topic.description,
        color: topic.color,
        icon: topic.icon
      })),

      projects: projects.map(project => ({
        id: project.id,
        name: project.title || `Project ${project.id}`,
        summary: project.summary,
        status: project.projectStatus
      })),

      assessments: assessments.map(assessment => ({
        id: assessment.id,
        name: assessment.title,
        course: assessment.course.title,
        courseId: assessment.course.id,
        maxScore: assessment.maxScore,
        passingScore: assessment.passingScore,
        type: assessment.title.toLowerCase().includes('quiz') ? 'Quiz' :
              assessment.title.toLowerCase().includes('exam') ? 'Exam' :
              assessment.title.toLowerCase().includes('practical') ? 'Practical' : 'Assessment'
      })),

      // Updated status options based on attendance
      statusOptions: [
        'Scheduled',
        'Completed',
        'Not Completed',
        'Not Started'
      ],

      // Extract unique companies from training recipients
      companies: [...new Set(trainingRecipients.map(tr => tr.name))].sort()
    };

    res.status(200).json({
      success: true,
      data: filterOptions
    });
  }
});
