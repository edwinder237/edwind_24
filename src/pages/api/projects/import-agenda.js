import prisma from '../../../lib/prisma';
import { id, listOf, optional, STAYS, text, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { NEW_PROJECT_SETTINGS } from '../../../lib/constants.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readTimeZone } from '../../../lib/api/requestFields.js';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { requireImportHours } from '../../../lib/projects/importSchedule.js';
import { planImport, readGroups, readTrainingPlan, saveSessions } from '../../../lib/projects/agendaImport.js';
import { isChosenZone } from '../../../lib/projects/projectClock.js';

// The host stops a request after 15 seconds. The import ends before it, so that the person still gets an answer: after
// 2 seconds without a connection, or 8 of work and at most 3 for the question that is with the database at that moment.
const MOST_TIME = { maxWait: 2000, timeout: 8000 };
const MOST_TIME_PER_QUESTION = 3000;

// For a window that was opened before the import answered with its result: it asks for the progress of this number.
const FINISHED = 'finished';

export default createHandler({
  scope: 'org',
  accepts: {
    GET: { query: { jobId: text('The number of the import') } },
    POST: {
      body: {
        projectId: id('The project\'s number'),
        trainingPlanId: id('The training plan\'s number'),
        selectedGroups: optional(listOf('The list of groups', id('a group\'s number')), { empty: [] }),
        includeAllParticipants: optional(yesNo('Whether everybody takes part')),
        assignByRole: optional(yesNo('Whether the roles count')),
        selectedRoles: optional(listOf('The list of roles', id('a role\'s number')), { empty: [] }),
        // Without an answer it does
        preserveExistingEvents: optional(yesNo('Whether the import goes around the sessions that are there'), { empty: STAYS }),
        timezone: optional(text('The time zone')),
      },
    },
  },

  // Only such an older window asks this. It closes when its import is finished, and stops waiting for any other.
  GET: async (req, res) => {
    const { jobId } = req.query;
    if (jobId === FINISHED) return res.status(200).json({ jobId, status: 'completed' });
    return res.status(200).json({
      jobId,
      status: 'failed',
      error: "The progress of this import can't be shown any more. Look at the agenda before you import again."
    });
  },

  /**
   * Imports a training plan and answers when it is done. Everything is written in one step: when the import is
   * refused, fails or is cut off, the agenda is as it was.
   *
   * With a time zone in the request, a project for which nobody chose one yet gets it. Any other keeps its own.
   */
  POST: async (req, res) => {
    const {
      projectId,
      trainingPlanId,
      selectedGroups = [],
      includeAllParticipants = false,
      assignByRole = false,
      selectedRoles = [],
      preserveExistingEvents = true
    } = req.body;
    const askedZone = readTimeZone(req.body.timezone, 'The time zone');

    // The project and the training plan must both belong to the caller's organization
    const project = await requireProject(req, projectId, { select: { id: true, startDate: true, endDate: true } });

    try {
      const { sessions, warnings, timezone, total } = await prisma.$transaction(async (tx) => {
        // One import into a project at a time, also when the button is clicked twice. The lock ends with this step, and
        // when the host freezes this code halfway, the database ends the step itself.
        const [{ free }] = await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(MOST_TIME_PER_QUESTION)}, true), set_config('idle_in_transaction_session_timeout', ${String(MOST_TIME.timeout)}, true), pg_try_advisory_xact_lock(hashtextextended(${`import-agenda ${project.id}`}, 0)) AS free`;
        if (!free) throw new ConflictError('An import into this project is already running. Wait a moment, then look at the agenda.');

        const plan = await readTrainingPlan(tx, trainingPlanId, req.orgContext.subOrganizationIds, project.id);
        if (!plan) throw new NotFoundError('Training plan not found');

        let settings = await tx.project_settings.findUnique({ where: { projectId: project.id } });
        if (settings) requireImportHours(settings);

        const all = await readGroups(tx, project.id);
        const isForAll = includeAllParticipants || selectedGroups.length === 0;
        const groups = isForAll ? all : all.filter(({ id }) => selectedGroups.includes(id));
        if (groups.length === 0) throw new ValidationError('The import needs at least one group of this project');

        const agenda = preserveExistingEvents
          ? await tx.events.findMany({ where: { projectId: project.id }, select: { start: true, end: true } })
          : null;

        settings ??= await tx.project_settings.create({
          data: {
            projectId: project.id,
            startDate: project.startDate || new Date(),
            endDate: project.endDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            ...NEW_PROJECT_SETTINGS,
            createdBy: 'system'
          }
        });
        if (askedZone && askedZone !== settings.timezone && !isChosenZone(settings.timezone)) {
          // Only while it is still the one that was read: a zone that somebody chooses at this moment stays
          const old = { projectId: project.id, timezone: settings.timezone };
          const { count } = await tx.project_settings.updateMany({ where: old, data: { timezone: askedZone, updatedBy: req.orgContext.userId } });
          if (count === 0) throw new ConflictError('The settings of this project were just changed. Import again.');
          // As when it is changed in the settings: the sessions that say the old zone say the new one
          await tx.events.updateMany({ where: old, data: { timezone: askedZone } });
          settings = { ...settings, timezone: askedZone };
        }

        const planned = planImport(plan, { settings, groups, agenda }, assignByRole ? selectedRoles : []);
        await saveSessions(tx, planned.sessions, project.id, plan);
        return { ...planned, total: plan.days.reduce((items, day) => items + day.modules.length, 0) };
      }, MOST_TIME);

      return res.status(200).json({
        success: true,
        jobId: FINISHED,
        status: 'completed',
        processed: total,
        total,
        created: sessions.length,
        timezone,
        warnings: warnings.length,
        warningMessages: warnings,
        message: `Import completed. Created ${sessions.length} events with ${warnings.length} warnings.`
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      logFailure('Import agenda error:', error, req);
      return res.status(500).json({
        success: false,
        status: 'failed',
        error: 'The import stopped because of an unexpected error, and nothing was saved. Look at the agenda, then import again.'
      });
    }
  }
});
