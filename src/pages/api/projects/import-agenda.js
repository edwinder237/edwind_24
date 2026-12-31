import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { toRecordId } from '../../../lib/prisma/tenancy.js';
import { v4 as uuidv4 } from 'uuid';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { createPlaces, readWorkingHours, requireImportHours, toWorkingDay } from '../../../lib/projects/importSchedule.js';

// In-memory job tracking (in production, use Redis or database)
const jobStore = new Map();

export default createHandler({
  scope: 'org',

  GET: async (req, res) => {
    const { jobId } = req.query;

    if (!jobId) {
      return res.status(400).json({ error: 'Job ID is required' });
    }

    // A job is shown only to the organization that started it
    const job = jobStore.get(jobId);
    if (!job || job.organizationId !== req.orgContext.organizationId) {
      return res.status(404).json({ error: 'Job not found' });
    }

    const { organizationId, ...status } = job;
    return res.status(200).json(status);
  },

  POST: async (req, res) => {
    const {
      projectId,
      trainingPlanId,
      selectedGroups = [],
      includeAllParticipants = false,
      followProjectHours = true,
      assignByRole = false,
      selectedRoles = [],
      preserveExistingEvents = true
    } = req.body;

    if (!projectId || !trainingPlanId) {
      return res.status(400).json({
        success: false,
        message: 'Project ID and Training Plan ID are required'
      });
    }

    // The project and the training plan must both belong to the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true, project_settings: true } });
    const planId = toRecordId(trainingPlanId);
    const plan = planId === null ? null : await prisma.training_plans.findFirst({
      where: { id: planId, curriculum: { sub_organizationId: { in: req.orgContext.subOrganizationIds } } },
      select: { id: true }
    });

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Training plan not found'
      });
    }

    // No start date, or hours in which nothing can be planned: say so before anything is written.
    // A project without settings gets the usual ones.
    if (project.project_settings) requireImportHours(project.project_settings);

    // Create job ID for progress tracking
    const jobId = uuidv4();

    // Initialize job status
    const initialJobStatus = {
      jobId,
      organizationId: req.orgContext.organizationId,
      processed: 0,
      total: 0,
      warnings: 0,
      status: 'starting',
      message: 'Initializing import process...',
      events: [],
      startedAt: new Date().toISOString()
    };

    jobStore.set(jobId, initialJobStatus);

    // Return job ID immediately for client to track progress
    res.status(202).json({
      success: true,
      jobId,
      message: 'Import process started. Use jobId to track progress.'
    });

    // Start background processing
    processImportAgenda({
      projectId: project.id,
      trainingPlanId: plan.id,
      selectedGroups,
      includeAllParticipants,
      followProjectHours,
      assignByRole,
      selectedRoles,
      preserveExistingEvents,
      subOrganizationIds: req.orgContext.subOrganizationIds,
      jobId
    }).catch(error => {
      logFailure('Import agenda error:', error, req);
      const job = jobStore.get(jobId);
      if (job) {
        job.status = 'failed';
        job.error = 'The import stopped because of an unexpected error. Check what is in the agenda, then import again.';
        job.completedAt = new Date().toISOString();
        jobStore.set(jobId, job);
      }
    });
  }
});

async function processImportAgenda(options) {
  const {
    projectId,
    trainingPlanId,
    selectedGroups,
    includeAllParticipants,
    followProjectHours,
    assignByRole,
    selectedRoles,
    preserveExistingEvents,
    subOrganizationIds,
    jobId
  } = options;

  let job = jobStore.get(jobId);

  try {
    // Update job status
    job.status = 'in-progress';
    job.message = 'Fetching project and training plan data...';
    jobStore.set(jobId, job);

    // Fetch project with settings
    const project = await prisma.projects.findUnique({
      where: { id: projectId },
      include: {
        project_settings: true,
        groups: {
          include: {
            participants: {
              include: {
                participant: {
                  include: {
                    participant: true
                  }
                }
              }
            }
          }
        }
      }
    });

    if (!project) {
      throw new Error('Project not found');
    }

    // Get or create project settings with defaults
    let projectSettings = project.project_settings;
    if (!projectSettings) {
      projectSettings = await prisma.project_settings.create({
        data: {
          projectId: projectId,
          startDate: project.startDate || new Date(),
          endDate: project.endDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          startOfDayTime: '09:00',
          endOfDayTime: '17:00',
          lunchTime: '12:00-13:00',
          timezone: 'UTC',
          workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
          createdBy: 'system'
        }
      });
    }

    // Fetch training plan with all nested data
    const ownContent = { sub_organizationId: { in: subOrganizationIds } };
    const trainingPlan = await prisma.training_plans.findUnique({
      where: { id: trainingPlanId },
      include: {
        days: {
          orderBy: { dayNumber: 'asc' },
          include: {
            modules: {
              // A plan item that names another organization's course, module or activity is left out
              where: {
                AND: [
                  { OR: [{ courseId: null }, { course: ownContent }] },
                  { OR: [{ moduleId: null }, { module: { course: ownContent } }] },
                  { OR: [{ supportActivityId: null }, { supportActivity: { curriculum: ownContent } }] }
                ]
              },
              orderBy: { moduleOrder: 'asc' },
              include: {
                course: {
                  include: {
                    course_participant_roles: {
                      include: {
                        role: true
                      }
                    },
                    modules: true
                  }
                },
                module: {
                  include: {
                    course: {
                      include: {
                        course_participant_roles: {
                          include: {
                            role: true
                          }
                        }
                      }
                    },
                    activities: true
                  }
                },
                supportActivity: true
              }
            }
          }
        }
      }
    });

    if (!trainingPlan) {
      throw new Error('Training plan not found');
    }

    // Calculate total items for progress tracking
    const totalItems = trainingPlan.days.reduce((total, day) => total + day.modules.length, 0);
    job.total = totalItems;
    job.message = `Processing ${totalItems} training items...`;
    jobStore.set(jobId, job);

    // Determine which groups to process
    let targetGroups = project.groups;
    if (!includeAllParticipants && selectedGroups.length > 0) {
      targetGroups = project.groups.filter(g => selectedGroups.includes(g.id));
    }

    if (targetGroups.length === 0) {
      throw new Error('No valid groups found for assignment');
    }

    // Get existing events if preserving
    let existingEvents = [];
    if (preserveExistingEvents) {
      existingEvents = await prisma.events.findMany({
        where: { projectId: projectId },
        select: { start: true, end: true }
      });
    }

    // Initialize scheduling
    const workingHours = readWorkingHours(projectSettings);
    const projectStartDate = new Date(projectSettings.startDate);
    const places = createPlaces(workingHours, projectStartDate);

    const createdEvents = [];
    const warnings = [];

    // Process each training plan day
    for (const planDay of trainingPlan.days) {
      job.message = `Processing day ${planDay.dayNumber} of ${trainingPlan.totalDays}...`;
      jobStore.set(jobId, job);

      // Each training plan day maps to a calendar day (Day 1 = start date, Day 2 = start date + 1, etc.),
      // or the first working day after it. Its sessions begin with the working hours.
      const targetDate = new Date(projectStartDate);
      targetDate.setDate(targetDate.getDate() + (planDay.dayNumber - 1));
      let currentScheduleTime = toWorkingDay(targetDate, workingHours.workingDays);
      currentScheduleTime.setHours(0, workingHours.start, 0, 0);

      // Track if this day has any events (for lunch break creation)
      let dayHasEvents = false;

      // Process items in the exact sequence they appear in the training plan
      // First pass: Group modules by course to understand course boundaries
      const courseGroups = new Map();
      const sequencedItems = [];

      // Group modules by course and track the sequence
      for (const planModule of planDay.modules) {
        if (planModule.supportActivity || planModule.supportActivityId) {
          // Support activity - add directly to sequence
          sequencedItems.push({
            type: 'supportActivity',
            order: planModule.moduleOrder,
            data: planModule
          });
        } else if (planModule.customTitle && !planModule.courseId && !planModule.moduleId) {
          // Custom activity - add directly to sequence
          sequencedItems.push({
            type: 'custom',
            order: planModule.moduleOrder,
            data: planModule
          });
        } else {
          // This is either a direct course reference or a module
          let courseId = null;
          let courseInfo = null;

          if (planModule.courseId || planModule.course) {
            // Direct course reference
            courseId = planModule.courseId;
            courseInfo = {
              course: planModule.course,
              modules: [],
              customTitle: planModule.course?.title || planModule.customTitle,
              customDuration: planModule.customDuration
            };
          } else if (planModule.moduleId && planModule.module?.courseId) {
            // Module reference - use parent course
            courseId = planModule.module.courseId;
            courseInfo = {
              course: planModule.module.course,
              modules: [planModule.module],
              customTitle: planModule.module.course?.title,
              customDuration: planModule.customDuration || planModule.module.course?.duration
            };
          }

          if (courseId) {
            if (courseGroups.has(courseId)) {
              // Add module to existing course group
              if (planModule.module && !courseGroups.get(courseId).modules.some(m => m.id === planModule.module.id)) {
                courseGroups.get(courseId).modules.push(planModule.module);
              }
              // Always ensure we're using the course title
              const existingInfo = courseGroups.get(courseId);
              if (planModule.module?.course?.title) {
                existingInfo.customTitle = planModule.module.course.title;
              }
              // Update the earliest order for this course
              const existingItem = sequencedItems.find(item => item.type === 'course' && item.courseId === courseId);
              if (existingItem && planModule.moduleOrder < existingItem.order) {
                existingItem.order = planModule.moduleOrder;
              }
            } else {
              // Create new course group
              courseGroups.set(courseId, courseInfo);
              // Add course to sequence
              sequencedItems.push({
                type: 'course',
                order: planModule.moduleOrder,
                courseId: courseId,
                data: courseInfo
              });
            }
          }
        }
      }

      // Sort items by their sequence order
      sequencedItems.sort((a, b) => a.order - b.order);

      // Process each item in sequence
      for (const sequencedItem of sequencedItems) {
        if (sequencedItem.type === 'course') {
          const courseId = sequencedItem.courseId;
          const courseInfo = sequencedItem.data;

          // Create course item info
          const itemInfo = {
            type: 'course',
            id: courseId,
            title: courseInfo.customTitle || courseInfo.course?.title || 'Course',
            duration: courseInfo.customDuration || courseInfo.course?.duration,
            item: courseInfo.course,
            modules: courseInfo.modules
          };

          try {
          const duration = resolveDuration(itemInfo);
          if (!duration) {
            warnings.push(`The course "${itemInfo.title}" has no duration, so it is not in the agenda. Add it by hand.`);
            job.processed++;
            jobStore.set(jobId, job);
            continue;
          }

          // Get required roles for this course
          const requiredRoles = getRequiredRoles(itemInfo, assignByRole, selectedRoles);

          // Schedule this course for ALL groups back-to-back
          for (let i = 0; i < targetGroups.length; i++) {
            const assignedGroup = targetGroups[i];

            // Check if group has participants with required roles
            const eligibleParticipants = getEligibleParticipants(assignedGroup, requiredRoles);

            if (eligibleParticipants.length === 0 && requiredRoles.length > 0) {
              warnings.push(`No participants in group "${assignedGroup.groupName}" match required roles for "${itemInfo.title}" - skipping group`);
              continue; // Skip this group and don't create events for it
            }

            // Schedule the event(s) - may split across days
            const eventDates = places.find(currentScheduleTime, duration, existingEvents);
            if (!eventDates) {
              warnings.push(`The course "${itemInfo.title}" doesn't fit into the project's working hours for the group "${assignedGroup.groupName}". Add it to the agenda by hand.`);
              job.processed++;
              jobStore.set(jobId, job);
              continue;
            }

            // Create event(s)
            for (const { start, end } of eventDates) {
              const eventTitle = `${itemInfo.title} - ${assignedGroup.groupName}`;

              const event = await createEvent({
                projectId: projectId,
                title: eventTitle,
                start,
                end,
                itemInfo,
                assignedGroup,
                eligibleParticipants,
                trainingPlan,
                isSupportActivity: false
              });

              createdEvents.push(event);
              dayHasEvents = true; // Mark that this day has events

              // Update existing events list for future conflict detection
              if (preserveExistingEvents) {
                existingEvents.push({ start, end });
              }
            }

            // Update schedule time for next group's session of this course
            if (eventDates.length > 0) {
              currentScheduleTime = new Date(eventDates[eventDates.length - 1].end);
            }

            // Update progress
            job.processed++;
            job.events = createdEvents;
            jobStore.set(jobId, job);
          }

          } catch (itemError) {
            logFailure(`Error processing course ${courseId}:`, itemError);
            warnings.push(`The course "${itemInfo.title}" could not be imported. Add it to the agenda by hand.`);
            job.processed++;
            jobStore.set(jobId, job);
          }

        } else if (sequencedItem.type === 'supportActivity') {
          // Process support activity
          const supportActivity = sequencedItem.data;

          const itemInfo = {
            type: 'supportActivity',
            id: supportActivity.supportActivityId,
            title: supportActivity.customTitle || supportActivity.supportActivity?.title || 'Support Activity',
            duration: supportActivity.customDuration || supportActivity.supportActivity?.duration,
            item: supportActivity.supportActivity
          };

          try {
            const duration = resolveDuration(itemInfo);
            const eventDates = duration ? places.find(currentScheduleTime, duration, existingEvents) : null;
            if (!eventDates) {
              warnings.push(duration
                ? `The support activity "${itemInfo.title}" doesn't fit into the project's working hours. Add it to the agenda by hand.`
                : `The support activity "${itemInfo.title}" has no duration, so it is not in the agenda. Add it by hand.`);
              job.processed++;
              jobStore.set(jobId, job);
              continue;
            }

            // Create event(s) for support activity
            for (const { start, end } of eventDates) {
              const event = await createEvent({
                projectId: projectId,
                title: itemInfo.title,
                start,
                end,
                itemInfo,
                assignedGroup: null, // No group assignment for support activities
                eligibleParticipants: [],
                trainingPlan,
                isSupportActivity: true
              });

              createdEvents.push(event);
              dayHasEvents = true; // Mark that this day has events

              if (preserveExistingEvents) {
                existingEvents.push({ start, end });
              }
            }

            // Update schedule time
            if (eventDates.length > 0) {
              currentScheduleTime = new Date(eventDates[eventDates.length - 1].end);
            }

            job.processed++;
            job.events = createdEvents;
            jobStore.set(jobId, job);

          } catch (itemError) {
            logFailure('Error processing support activity:', itemError);
            warnings.push(`The support activity "${itemInfo.title}" could not be imported. Add it to the agenda by hand.`);
            job.processed++;
            jobStore.set(jobId, job);
          }
        }
      }

      // Create lunch break event if this day has training events
      if (dayHasEvents && workingHours.lunch) {
        try {
          const lunchEvent = await createLunchBreakEvent({
            projectId: projectId,
            projectStartDate,
            workingHours,
            planDay,
            trainingPlan,
            existingEvents
          });

          if (lunchEvent) {
            createdEvents.push(lunchEvent);

            if (preserveExistingEvents) {
              existingEvents.push({
                start: new Date(lunchEvent.start),
                end: new Date(lunchEvent.end)
              });
            }
          }
        } catch (lunchError) {
          logFailure(`Error creating lunch break for day ${planDay.dayNumber}:`, lunchError);
          warnings.push(`The lunch break of day ${planDay.dayNumber} could not be created. Add it to the agenda by hand.`);
        }
      }

    }

    // Complete the job
    job.status = 'completed';
    job.warnings = warnings.length;
    job.warningMessages = warnings;
    job.message = `Import completed. Created ${createdEvents.length} events with ${warnings.length} warnings.`;
    job.completedAt = new Date().toISOString();
    jobStore.set(jobId, job);

  } catch (error) {
    logFailure('Import agenda processing error:', error);
    job.status = 'failed';
    job.error = 'The import stopped because of an unexpected error. Check what is in the agenda, then import again.';
    job.completedAt = new Date().toISOString();
    jobStore.set(jobId, job);
    throw error;
  }
}

// Helper functions

function resolveDuration(itemInfo) {
  // Return actual duration or 0 if not set
  return itemInfo.duration > 0 ? itemInfo.duration : 0;
}

function getRequiredRoles(itemInfo, assignByRole, selectedRoles) {
  if (!assignByRole || selectedRoles.length === 0) {
    return [];
  }

  let itemRoles = [];

  // Only courses have role assignments
  if (itemInfo.type === 'course') {
    // Check if we have course_participant_roles directly on the item
    if (itemInfo.item?.course_participant_roles) {
      itemRoles = itemInfo.item.course_participant_roles.map(cpr => cpr.role);
    }
    // Or if this was originally a module, check its parent course
    else if (itemInfo.item?.course?.course_participant_roles) {
      itemRoles = itemInfo.item.course.course_participant_roles.map(cpr => cpr.role);
    }
  }

  // Filter to only selected roles
  return itemRoles.filter(role => selectedRoles.includes(role.id));
}

function getEligibleParticipants(group, requiredRoles) {
  if (requiredRoles.length === 0) {
    // No role filtering, return all participants
    return group.participants.map(gp => gp.participant);
  }

  // Filter participants by required roles
  const requiredRoleIds = requiredRoles.map(role => role.id);
  return group.participants.filter(gp => {
    const participant = gp.participant.participant;
    return participant.roleId && requiredRoleIds.includes(participant.roleId);
  }).map(gp => gp.participant);
}

async function createEvent({ projectId, title, start, end, itemInfo, assignedGroup, eligibleParticipants, trainingPlan, isSupportActivity }) {
  // Create the event
  const eventData = {
    title,
    start: start.toISOString(),
    end: end.toISOString(),
    eventType: itemInfo.type === 'course' ? 'course' : 'other',
    courseId: itemInfo.type === 'course' ? itemInfo.id : null,
    projectId,
    extendedProps: {
      notes: `Auto-imported from training plan "${trainingPlan.title}"`,
      trainingPlanId: trainingPlan.id,
      itemType: itemInfo.type,
      itemId: itemInfo.id,
      groupId: isSupportActivity ? null : assignedGroup?.id,
      groupName: isSupportActivity ? null : assignedGroup?.groupName,
      isSupportActivity: isSupportActivity,
      audit: [{
        action: 'created',
        timestamp: new Date().toISOString(),
        source: 'training_plan_import',
        trainingPlanId: trainingPlan.id
      }]
    },
    eventStatus: 'scheduled',
    allDay: false,
    color: isSupportActivity ? '#FFA726' : (assignedGroup?.chipColor || '#2196F3'),
    backgroundColor: isSupportActivity ? '#FFA726' : (assignedGroup?.chipColor || '#2196F3'),
    editable: true
  };

  const event = await prisma.events.create({
    data: eventData
  });

  // Only create group and attendee associations for non-support activities
  if (!isSupportActivity && assignedGroup) {
    // Create event-group association
    await prisma.event_groups.create({
      data: {
        eventsId: event.id,
        groupId: assignedGroup.id
      }
    });

    // Create event-attendee associations
    for (const participant of eligibleParticipants) {
      await prisma.event_attendees.create({
        data: {
          eventsId: event.id,
          enrolleeId: participant.id,
          attendance_status: 'scheduled',
          createdBy: 'system'
        }
      });
    }
  }

  return event;
}

async function createLunchBreakEvent({ projectId, projectStartDate, workingHours, planDay, trainingPlan, existingEvents }) {
  // Calculate the lunch date based on the project start date and day number:
  // Day 1 = project start date, Day 2 = project start date + 1, etc., or the first working day after it
  const lunchDate = new Date(projectStartDate);
  lunchDate.setDate(lunchDate.getDate() + (planDay.dayNumber - 1));
  const adjustedLunchDate = toWorkingDay(lunchDate, workingHours.workingDays);

  const lunchStart = new Date(adjustedLunchDate);
  lunchStart.setHours(0, workingHours.lunch.start, 0, 0);
  const lunchEnd = new Date(adjustedLunchDate);
  lunchEnd.setHours(0, workingHours.lunch.end, 0, 0);

  // Get events for this specific day to find the best lunch slot
  const dayEvents = existingEvents.filter(existing => {
    const existingStart = new Date(existing.start);
    const eventDate = new Date(existingStart);
    eventDate.setHours(0, 0, 0, 0);
    const targetDate = new Date(adjustedLunchDate);
    targetDate.setHours(0, 0, 0, 0);
    return eventDate.getTime() === targetDate.getTime();
  }).sort((a, b) => new Date(a.start) - new Date(b.start));

  // If there are conflicts with the preferred lunch time, try to find a gap
  const hasConflict = dayEvents.some(existing => {
    const existingStart = new Date(existing.start);
    const existingEnd = new Date(existing.end);
    return (lunchStart < existingEnd && lunchEnd > existingStart);
  });

  if (hasConflict) {
    return null; // Don't create lunch break if it conflicts
  }

  // Create the lunch break event
  const eventData = {
    title: 'Lunch Break',
    start: lunchStart.toISOString(),
    end: lunchEnd.toISOString(),
    eventType: 'other',
    courseId: null,
    projectId,
    extendedProps: {
      notes: `Auto-created lunch break for training day ${planDay.dayNumber}`,
      trainingPlanId: trainingPlan.id,
      itemType: 'lunchBreak',
      dayNumber: planDay.dayNumber,
      isLunchBreak: true,
      audit: [{
        action: 'created',
        timestamp: new Date().toISOString(),
        source: 'training_plan_import_lunch',
        trainingPlanId: trainingPlan.id
      }]
    },
    eventStatus: 'scheduled',
    allDay: false,
    color: '#9E9E9E', // Gray color for lunch breaks
    backgroundColor: '#9E9E9E',
    editable: true
  };

  const event = await prisma.events.create({
    data: eventData
  });

  return event;
}
