import { createHandler } from '../../../lib/api/createHandler';
import { NEW_PROJECT_SETTINGS } from '../../../lib/constants.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import prisma from '../../../lib/prisma';
import { requireImportHours, toWorkingDay } from '../../../lib/projects/importSchedule.js';
import { projectClock } from '../../../lib/projects/projectClock.js';
import { calculateCourseDurationFromModules } from '../../../utils/durationCalculations';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { projectId } = req.body;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: 'Project ID is required'
      });
    }

    // The project must be one of the caller's organization
    const { id: verifiedProjectId } = await requireProject(req, projectId, { select: { id: true } });

    // Fetch project with project settings
    const project = await prisma.projects.findUnique({
      where: { id: verifiedProjectId },
      include: {
        project_settings: true
      }
    });

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found'
      });
    }


    // Get or create project settings with defaults
    let projectSettings = project.project_settings;
    if (!projectSettings) {
      projectSettings = await prisma.project_settings.create({
        data: {
          projectId: verifiedProjectId,
          ...NEW_PROJECT_SETTINGS,
          createdBy: 'system'
        }
      });
    }


    // No start date, or hours in which nothing can be planned: it ends here, before a session is written.
    // This import counts in whole hours.
    const { start, end, lunch, workingDays } = requireImportHours(projectSettings);
    const [startOfDay, endOfDay, lunchStart, lunchEnd] = [start, end, lunch?.start, lunch?.end].map((minute) => Math.floor(minute / 60));

    // Use dates from project_settings, not the main project table
    // They and every time below are on the project's clock, until a session is written
    const clock = projectClock(projectSettings.timezone);
    const projectEndDate = clock.at(projectSettings.endDate);
    const projectStartDate = clock.at(projectSettings.startDate);
    

    // Fetch groups first
    const groups = await prisma.groups.findMany({
      where: { projectId: verifiedProjectId }
    });

    if (groups.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No groups found in this project'
      });
    }


    // For each group, fetch their curriculums and courses separately
    const ownContent = { sub_organizationId: { in: readSubOrganizationIds(req.orgContext) } };
    const groupsWithCurriculums = [];
    for (const group of groups) {
      
      const groupCurriculums = await prisma.group_curriculums.findMany({
        where: { 
          groupId: group.id,
          isActive: true,
          // Only curriculums of the caller's organization, and in them only its courses
          curriculum: ownContent
        },
        include: {
          curriculum: {
            include: {
              curriculum_courses: {
                where: { course: ownContent },
                include: {
                  course: {
                    include: {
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
              }
            }
          }
        }
      });

      groupsWithCurriculums.push({
        ...group,
        group_curriculums: groupCurriculums
      });
    }


    // Helper function to check if a day is a working day
    const isWorkingDay = (date) => {
      const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
      const dayName = dayNames[date.getUTCDay()];
      return workingDays.includes(dayName);
    };

    // Helper function to advance to next working day
    const advanceToNextWorkingDay = (date) => {
      const nextDay = new Date(date);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      return toWorkingDay(nextDay, workingDays);
    };

    // Helper function to parse time string and set on date
    const setTimeOnDate = (date, timeString) => {
      const [hours, minutes] = timeString.split(':').map(Number);
      const newDate = new Date(date);
      newDate.setUTCHours(hours, minutes, 0, 0);
      return newDate;
    };

    const createdEvents = [];
    let currentScheduleTime = new Date(projectStartDate);
    
    
    // Ensure we start on a working day
    if (!isWorkingDay(currentScheduleTime)) {
      currentScheduleTime = advanceToNextWorkingDay(currentScheduleTime);
    }
    
    currentScheduleTime.setUTCHours(startOfDay, 0, 0, 0);

    // Check if project end date allows for any scheduling
    if (currentScheduleTime >= projectEndDate) {
      return res.status(400).json({
        success: false,
        message: `Cannot schedule courses: Project end date (${projectEndDate.toLocaleDateString(undefined, { timeZone: 'UTC' })}) is before the project start date (${projectStartDate.toLocaleDateString(undefined, { timeZone: 'UTC' })}). Please extend the project end date.`
      });
    }


    // Track which days already have lunch events
    const lunchDatesCreated = new Set();

    // First, collect all unique courses with their assigned groups
    const courseGroupMap = new Map();
    
    for (const group of groupsWithCurriculums) {
      if (!group.group_curriculums || group.group_curriculums.length === 0) {
        continue;
      }

      // Process each curriculum assigned to this group
      for (const groupCurriculum of group.group_curriculums) {
        for (const curriculumCourse of groupCurriculum.curriculum.curriculum_courses) {
          const course = curriculumCourse.course;
          const courseKey = course.id;

          if (!courseGroupMap.has(courseKey)) {
            courseGroupMap.set(courseKey, {
              course: course,
              groups: [],
              curriculumTitle: groupCurriculum.curriculum.title
            });
          }

          // Add this group to the course
          courseGroupMap.get(courseKey).groups.push({
            id: group.id,
            groupName: group.groupName,
            chipColor: group.chipColor
          });
        }
      }
    }


    // Process each course and schedule all its group sessions before moving to next course
    for (const [courseId, courseData] of courseGroupMap) {
      const course = courseData.course;
      const assignedGroups = courseData.groups;
      
      
      // Calculate course duration
      const courseDuration = calculateCourseDurationFromModules(course.modules || []);

      // Schedule sessions for all groups assigned to this course
      for (const group of assignedGroups) {
        
        // Check if we can fit this course before project end date
        const estimatedEndDate = new Date(currentScheduleTime);
        estimatedEndDate.setUTCMinutes(estimatedEndDate.getUTCMinutes() + courseDuration);
        
        if (estimatedEndDate > projectEndDate) {
          break;
        }

        // Ensure we start at the beginning of a working day if needed
        if (!isWorkingDay(currentScheduleTime)) {
          currentScheduleTime = advanceToNextWorkingDay(currentScheduleTime);
          currentScheduleTime.setUTCHours(startOfDay, 0, 0, 0);
        }

        const eventStart = new Date(currentScheduleTime);
        const eventEnd = new Date(eventStart);
        eventEnd.setUTCMinutes(eventEnd.getUTCMinutes() + courseDuration);


        // Create the course event
        const eventData = {
          title: `${course.title} - ${group.groupName}`,
          start: clock.toMoment(eventStart).toISOString(),
          end: clock.toMoment(eventEnd).toISOString(),
          timezone: clock.timeZone,
          eventType: 'course',
          courseId: course.id,
          projectId: verifiedProjectId,
          extendedProps: {
            notes: `Auto-imported from curriculum "${courseData.curriculumTitle}" for group "${group.groupName}". Duration: ${courseDuration} minutes`,
            groupId: group.id,
            groupName: group.groupName
          },
          eventStatus: 'scheduled',
          allDay: false,
          color: group.chipColor || '#2196F3',
          backgroundColor: group.chipColor || '#2196F3',
          editable: true
        };

        const createdEvent = await prisma.events.create({
          data: eventData,
          include: {
            course: true
          }
        });

        createdEvents.push(createdEvent);

        // Check if we need to create a lunch event for this day
        const eventDate = eventStart.toISOString().slice(0, 10);
        if (lunch && !lunchDatesCreated.has(eventDate)) {
          
          // Create lunch event based on project settings time
          const lunchDate = new Date(eventStart);
          lunchDate.setUTCHours(lunchStart, 0, 0, 0); // Use lunchStart from project settings
          
          const lunchEndDate = new Date(lunchDate);
          lunchEndDate.setUTCHours(lunchEnd, 0, 0, 0); // Use lunchEnd from project settings

          const lunchEventData = {
            title: 'Lunch',
            start: clock.toMoment(lunchDate).toISOString(),
            end: clock.toMoment(lunchEndDate).toISOString(),
            timezone: clock.timeZone,
            eventType: 'other',
            projectId: verifiedProjectId,
            extendedProps: {
              notes: `Daily lunch break from ${projectSettings.lunchTime}`,
              lunchEvent: true
            },
            eventStatus: 'scheduled',
            allDay: false,
            color: '#FFA726',
            backgroundColor: '#FFA726',
            editable: true
          };

          const lunchEvent = await prisma.events.create({
            data: lunchEventData
          });

          createdEvents.push(lunchEvent);
          lunchDatesCreated.add(eventDate);
        }

        // Set next course start time to end of current course
        currentScheduleTime = new Date(eventEnd);
        
        // If we're past the end of day, move to next working day
        if (currentScheduleTime.getUTCHours() >= endOfDay) {
          currentScheduleTime = advanceToNextWorkingDay(currentScheduleTime);
          currentScheduleTime.setUTCHours(startOfDay, 0, 0, 0);
        }
      }
      
    }

    // Calculate total courses across all groups
    const totalCourses = groupsWithCurriculums.reduce((total, group) => {
      return total + (group.group_curriculums?.flatMap(gc => 
        gc.curriculum.curriculum_courses
      ).length || 0);
    }, 0);

    const response = {
      success: true,
      message: `Successfully imported ${createdEvents.length} events (courses + lunch breaks) from curriculum for ${groupsWithCurriculums.length} groups`,
      events: createdEvents,
      totalCourses: totalCourses,
      importedCount: createdEvents.length,
      groupsProcessed: groupsWithCurriculums.length
    };

    res.status(201).json(response);
  }
});