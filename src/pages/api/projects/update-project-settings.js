import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { readTimeZone } from '../../../lib/api/requestFields.js';
import { NEW_PROJECT_SETTINGS } from '../../../lib/constants.js';
import { scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import prisma from "../../../lib/prisma";
import { NotFoundError } from '../../../lib/errors/index.js';
import { requireWorkingHours } from '../../../lib/projects/importSchedule.js';
import { PROJECT_SETTINGS } from '../../../lib/projects/projectFields.js';

const HOURS = ['startOfDayTime', 'endOfDayTime', 'lunchTime', 'workingDays'];

export default createHandler({
  scope: 'org',
  accepts: { PUT: { body: { projectId: id('The project\'s number'), ...PROJECT_SETTINGS } } },
  PUT: async (req, res) => {
    const { userId } = req.orgContext;
    // Only what was sent
    const { projectId, ...changes } = req.body;

    // Check the project exists in the caller's organization
    const project = await scopedFindFirst(req.orgContext, 'projects', {
      where: { id: projectId },
      select: { id: true, title: true }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    const existing = await prisma.project_settings.findUnique({
      where: { projectId },
      select: { timezone: true, startOfDayTime: true, endOfDayTime: true, lunchTime: true, workingDays: true }
    });

    // Working hours are saved only if sessions can be planned in them: the new ones together with those
    // that stay. Other settings can be saved whatever hours the project has.
    if (HOURS.some((field) => changes[field] !== undefined)) {
      requireWorkingHours({ ...existing, ...changes });
    }

    const movesZone = changes.timezone !== undefined && changes.timezone !== existing?.timezone;
    if (movesZone) readTimeZone(changes.timezone, 'The time zone');

    const [settings, affectedEvents] = await prisma.$transaction(async (tx) => {
      const saved = await tx.project_settings.upsert({
        where: { projectId },
        update: { ...changes, updatedBy: userId },
        create: { ...NEW_PROJECT_SETTINGS, ...changes, projectId, createdBy: userId }
      });
      // The sessions that have the project's zone go along. One that somebody gave another zone keeps it
      if (!movesZone || !existing?.timezone) return [saved, 0];
      const { count } = await tx.events.updateMany({
        where: { projectId, timezone: existing.timezone },
        data: { timezone: changes.timezone }
      });
      return [saved, count];
    });

    res.status(200).json({
      success: true,
      message: 'Project settings updated successfully',
      project,
      settings,
      affectedEvents
    });
  }
});
