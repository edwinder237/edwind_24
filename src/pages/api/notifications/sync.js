import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { projectClock } from '../../../lib/projects/projectClock.js';

/** How many days the last day of a project is past, on the project's own calendar: on that day itself none */
function daysPast({ endDate, project_settings: settings }, now) {
  const { dayOf, chosenDay } = projectClock(settings?.timezone);
  // The settings have the day that the project's screen shows
  const lastDay = chosenDay(settings?.endDate || endDate);
  return lastDay === null ? 0 : (Date.parse(dayOf(now)) - Date.parse(lastDay)) / 86400000;
}

export default createHandler({
  POST: async (req, res) => {
    const now = new Date();

    // Find non-completed projects with their settings (org-scoped via req.db)
    const projects = await req.db.projects.findMany({
      where: {
        projectStatus: { notIn: ['completed', 'archived', 'cancelled'] },
        deletedAt: null,
      },
      select: {
        id: true,
        title: true,
        endDate: true,
        sub_organizationId: true,
        project_settings: {
          select: { endDate: true, timezone: true },
        },
      },
    });

    const overdueProjects = projects
      .map((project) => ({ ...project, daysOverdue: daysPast(project, now) }))
      .filter(({ daysOverdue }) => daysOverdue > 0);

    if (overdueProjects.length === 0) {
      return res.status(200).json({ created: 0 });
    }

    // Build notification records with dedupeKeys
    const notifications = overdueProjects.map(({ daysOverdue, ...p }) => ({
      type: 'PROJECT_OVERDUE',
      title: 'Project Overdue',
      message: `"${p.title}" is ${daysOverdue} day${daysOverdue !== 1 ? 's' : ''} past its end date and not yet completed.`,
      referenceId: String(p.id),
      referenceType: 'project',
      sub_organizationId: p.sub_organizationId,
      dedupeKey: `PROJECT_OVERDUE:${p.id}`,
    }));

    // Bulk insert, skipping duplicates (idempotent)
    const result = await prisma.notifications.createMany({
      data: notifications,
      skipDuplicates: true,
    });

    return res.status(200).json({ created: result.count });
  },
});
