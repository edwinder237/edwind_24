import { transformCourseWithCompletion } from "../../../utils/courseCompletionCalculator";
import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { membersStillIn } from '../../../lib/projects/projectMembers.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { groupId: id('The group\'s number') } } },
  GET: async (req, res) => {
    const group = await req.db.groups.findFirst({
      where: { id: req.query.groupId },
      include: {
        project: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });
    if (!group) throw new NotFoundError('Group not found');

    // Get the project ID for filtering events
    const projectId = group.project.id;
    
    // Get all participants in this group to check event attendance
    const groupParticipants = await req.db.group_participants.findMany({
      where: { groupId: group.id },
      select: { participantId: true, participant: { select: { status: true } } }
    });
    
    const groupParticipantIds = membersStillIn(groupParticipants).map(gp => gp.participantId);

    // Fetch all curriculums assigned to this group
    const groupCurriculums = await req.db.group_curriculums.findMany({
      where: {
        groupId: group.id,
        isActive: true
      },
      include: {
        curriculum: {
          include: {
            curriculum_courses: {
              include: {
                course: {
                  select: {
                    id: true,
                    title: true,
                    summary: true,
                    events: {
                      where: {
                        projectId: projectId
                      },
                      select: {
                        id: true,
                        title: true,
                        event_groups: {
                          where: {
                            groupId: group.id
                          },
                          select: {
                            id: true
                          }
                        },
                        event_attendees: {
                          select: {
                            enrolleeId: true,
                            attendance_status: true,
                            enrollee: {
                              select: {
                                id: true,
                                participant: {
                                  select: {
                                    id: true
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      orderBy: {
        assignedAt: 'desc'
      }
    });

    // Transform the data for frontend consumption
    const transformedCurriculums = groupCurriculums.map(gc => {
      const courses = gc.curriculum.curriculum_courses.map(cc => {
        // Use the extracted function to transform course with completion data
        return transformCourseWithCompletion(cc.course, groupParticipantIds);
      });
      
      return {
        assignmentId: gc.id,
        assignedAt: gc.assignedAt,
        isActive: gc.isActive,
        curriculum: {
          id: gc.curriculum.id,
          title: gc.curriculum.title,
          description: gc.curriculum.description,
          courseCount: gc.curriculum.curriculum_courses.length,
          courses: courses
        }
      };
    });

    res.status(200).json({
      success: true,
      group: {
        id: group.id,
        groupName: group.groupName,
        project: group.project
      },
      curriculums: transformedCurriculums,
      count: transformedCurriculums.length
    });
  }
});