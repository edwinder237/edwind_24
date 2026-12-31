import { createHandler } from '../../../lib/api/createHandler';
import { NEW_PROJECT_SETTINGS } from '../../../lib/constants.js';
import { scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import { toRecordId } from '../../../lib/prisma/tenancy.js';
import prisma from "../../../lib/prisma";
import { logFailure } from '../../../lib/errors/errorLog.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { requireWorkingHours } from '../../../lib/projects/importSchedule.js';

const HOURS = ['startOfDayTime', 'endOfDayTime', 'lunchTime', 'workingDays'];

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    try {
    const {
      projectId,
      startDate,
      endDate,
      startOfDayTime,
      endOfDayTime,
      lunchTime,
      timezone,
      workingDays
    } = req.body;

    if (!projectId) {
      return res.status(400).json({ 
        error: 'Missing required parameter', 
        details: 'projectId is required'
      });
    }

    // Check the project exists in the caller's organization
    const projectRecordId = toRecordId(projectId);
    const project = projectRecordId === null ? null : await scopedFindFirst(req.orgContext, 'projects', {
      where: { id: projectRecordId },
      select: { id: true, title: true }
    });

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Prepare update data
    const updateData = {
      updatedBy: req.orgContext.userId
    };

    // Add optional fields only if provided
    if (startDate !== undefined) {
      updateData.startDate = startDate ? new Date(startDate) : null;
    }
    if (endDate !== undefined) {
      updateData.endDate = endDate ? new Date(endDate) : null;
    }
    if (startOfDayTime !== undefined) {
      updateData.startOfDayTime = startOfDayTime;
    }
    if (endOfDayTime !== undefined) {
      updateData.endOfDayTime = endOfDayTime;
    }
    if (lunchTime !== undefined) {
      updateData.lunchTime = lunchTime;
    }
    if (timezone !== undefined) {
      updateData.timezone = timezone;
    }
    if (workingDays !== undefined) {
      updateData.workingDays = Array.isArray(workingDays) ? workingDays : [];
    }

    const existing = await prisma.project_settings.findUnique({
      where: { projectId: project.id },
      select: { timezone: true, startOfDayTime: true, endOfDayTime: true, lunchTime: true, workingDays: true }
    });

    // Working hours are saved only if sessions can be planned in them: the new ones together with those
    // that stay. Other settings can be saved whatever hours the project has.
    if (HOURS.some((field) => updateData[field] !== undefined)) {
      requireWorkingHours({ ...existing, ...updateData });
    }

    // The old timezone, so we can cascade to events
    const oldTimezone = existing?.timezone;

    // Upsert project settings (create if doesn't exist, update if exists)
    const projectSettings = await prisma.project_settings.upsert({
      where: { projectId: project.id },
      update: updateData,
      create: {
        projectId: project.id,
        startDate: updateData.startDate || null,
        endDate: updateData.endDate || null,
        startOfDayTime: updateData.startOfDayTime || NEW_PROJECT_SETTINGS.startOfDayTime,
        endOfDayTime: updateData.endOfDayTime || NEW_PROJECT_SETTINGS.endOfDayTime,
        lunchTime: updateData.lunchTime || NEW_PROJECT_SETTINGS.lunchTime,
        timezone: updateData.timezone || NEW_PROJECT_SETTINGS.timezone,
        workingDays: updateData.workingDays || NEW_PROJECT_SETTINGS.workingDays,
        createdBy: req.orgContext.userId
      }
    });

    // Cascade timezone change to events that still have the old timezone
    let affectedEvents = 0;
    if (timezone && oldTimezone && oldTimezone !== timezone) {
      const result = await prisma.events.updateMany({
        where: {
          projectId: project.id,
          timezone: oldTimezone
        },
        data: { timezone }
      });
      affectedEvents = result.count;
    }

    res.status(200).json({
      success: true,
      message: 'Project settings updated successfully',
      project: {
        id: project.id,
        title: project.title
      },
      settings: projectSettings,
      affectedEvents
    });

  } catch (error) {
    if (error instanceof ValidationError) throw error;
    logFailure('Error updating project settings:', error, req);

    // Handle Prisma-specific errors
    if (error.code === 'P2002') {
      return res.status(409).json({
        error: 'Duplicate constraint violation',
        details: 'Project settings already exist for this project'
      });
    }

    res.status(500).json({
      error: "Internal Server Error",
      message: "Failed to update project settings"
    });
  }
  }
});