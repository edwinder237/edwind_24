/**
 * GET /api/projects/training-report-data
 *
 * Aggregates all data needed for the training report PDF:
 * project info, organization + logo, daily notes, events/attendance, parking lot items.
 *
 * Every day in it is text like "2027-01-04", to be printed as it stands: the day a session has in the
 * project's time zone, as in the trainer schedule, or the day a note was saved for.
 */

import prisma from '../../../lib/prisma';
import { id, oneOf, optional } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { generateLearningSummary } from '../../../lib/ai/gemini';
import { ownLogoAddress, ownLogoAsData } from '../../../lib/projects/pdfImages';
import { projectClock } from '../../../lib/projects/projectClock.js';
import { safeHttpUrl } from '../../../lib/email/safeHtml';
import { logFailure } from '../../../lib/errors/errorLog.js';

const NO_SUMMARY = 'The AI summary of the daily notes could not be made this time. The report lists their key highlights and challenges instead.';

/** The day a note was saved for. It is a day in the database as well, without a time or a time zone */
const savedDay = (date) => date.toISOString().slice(0, 10);

export default createHandler({
  scope: 'org',
  accepts: {
    GET: {
      query: {
        projectId: id('The project\'s number'),
        language: optional(oneOf('The language', ['en', 'fr', 'es', 'pt', 'de'])),
      },
    },
  },

  GET: async (req, res) => {
    // The project must be one of the caller's organization; everything below is read by its id
    const { id: projectId } = await requireProject(req, req.query.projectId, { select: { id: true } });

    // Fetch project with relations
    const project = await prisma.projects.findUnique({
      where: { id: projectId },
      include: {
        project_instructors: {
          include: { instructor: true }
        },
        sub_organization: {
          include: {
            organization: {
              select: { id: true, title: true, logo_url: true }
            }
          }
        },
        project_settings: true
      }
    });

    if (!project) return res.status(404).json({ error: 'Project not found' });
    const clock = projectClock(project.project_settings?.timezone);

    // Fetch daily training notes (chronological)
    const dailyNotes = await prisma.daily_training_notes.findMany({
      where: { projectId },
      orderBy: { date: 'asc' }
    });

    // Fetch events with attendees for attendance computation
    const events = await prisma.events.findMany({
      where: { projectId },
      orderBy: { start: 'asc' },
      include: {
        event_attendees: {
          include: {
            enrollee: {
              include: {
                participant: {
                  select: { firstName: true, lastName: true }
                }
              }
            }
          }
        },
        course: { select: { title: true } }
      }
    });

    // Fetch needs analysis
    const needsAnalysis = await prisma.project_needs_analysis.findUnique({
      where: { projectId }
    });

    // Fetch parking lot items
    const parkingLotItems = await prisma.parking_lot_items.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' }
    });

    // Who is in the project, and who attended and left: the attendance below counts both
    const attended = { event: { projectId }, attendance_status: { in: ['present', 'late'] } };
    const participantCount = await prisma.project_participants.count({
      where: { projectId, OR: [{ status: 'active' }, { event_attendees: { some: attended } }] }
    });

    // Compute daily attendance from events
    const attendanceByDate = {};
    let totalPresent = 0;
    let totalLate = 0;
    let totalAbsent = 0;
    let totalScheduled = 0;

    events.forEach(event => {
      const dateKey = clock.dayOf(event.start);
      if (!attendanceByDate[dateKey]) {
        attendanceByDate[dateKey] = { present: 0, late: 0, absent: 0, total: 0, sessions: 0 };
      }
      attendanceByDate[dateKey].sessions++;

      (event.event_attendees || []).forEach(att => {
        const status = att.attendance_status || 'scheduled';
        attendanceByDate[dateKey].total++;
        if (status === 'present') { attendanceByDate[dateKey].present++; totalPresent++; }
        else if (status === 'late') { attendanceByDate[dateKey].late++; totalLate++; }
        else if (status === 'absent') { attendanceByDate[dateKey].absent++; totalAbsent++; }
        totalScheduled++;
      });
    });

    // Build session notes from events (grouped by date)
    const sessionNotesByDate = {};
    events.forEach(event => {
      const dateKey = clock.dayOf(event.start);
      const notes = event.extendedProps?.notes;
      if (notes) {
        if (!sessionNotesByDate[dateKey]) sessionNotesByDate[dateKey] = [];
        const timeStr = clock.at(event.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' });
        sessionNotesByDate[dateKey].push(`[${timeStr}] ${event.title}: ${notes}`);
      }
    });

    // Lead instructor
    const leadInstructor = project.project_instructors?.find(
      pi => pi.instructorType === 'lead' || pi.instructorType === 'main'
    ) || project.project_instructors?.[0];

    const organization = project.sub_organization?.organization || null;

    // The organization's own logo as data, so @react-pdf/renderer can embed it
    const logoDataUrl = await ownLogoAsData({
      logoUrl: organization?.logo_url,
      organizationId: req.orgContext.organizationId
    });

    // Generate AI learning summary from daily notes + session notes
    let learningSummary = [];
    let summaryNotice = null; // for the person who asked, when the notes couldn't be summarized
    const reportLanguage = req.query.language || project.language || 'en';
    try {
      // Merge DB daily notes with event session notes for the AI
      const notesForAI = dailyNotes.map(n => {
        const dateKey = savedDay(n.date);
        return {
          date: dateKey,
          sessionNotes: n.sessionNotes || '',
          keyHighlights: n.keyHighlights || [],
          challenges: n.challenges || [],
          eventSessionNotes: sessionNotesByDate[dateKey] || []
        };
      });

      // Also include dates that only have event session notes (no DB daily note)
      const dbDates = new Set(notesForAI.map(n => n.date));
      Object.entries(sessionNotesByDate).forEach(([date, notes]) => {
        if (!dbDates.has(date) && notes.length > 0) {
          notesForAI.push({
            date,
            sessionNotes: notes.join('\n\n'),
            keyHighlights: [],
            challenges: [],
            eventSessionNotes: notes
          });
        }
      });

      // Combine sessionNotes with eventSessionNotes for each day
      const combinedNotes = notesForAI.map(n => ({
        date: n.date,
        sessionNotes: [n.sessionNotes, ...n.eventSessionNotes].filter(Boolean).join('\n\n'),
        keyHighlights: n.keyHighlights,
        challenges: n.challenges
      })).filter(n => n.sessionNotes || n.keyHighlights.length > 0 || n.challenges.length > 0);

      if (combinedNotes.length > 0) {
        const result = await generateLearningSummary(combinedNotes, {
          tone: 'executive',
          language: reportLanguage,
          projectTitle: project.title
        });
        learningSummary = result.learningSummary || [];
        if (learningSummary.length === 0) summaryNotice = NO_SUMMARY;
      }
    } catch (e) {
      logFailure('[Training Report] Learning summary generation failed:', e, req);
      // Non-fatal: report will render without AI summary
      summaryNotice = NO_SUMMARY;
    }

    return res.status(200).json({
      success: true,
      data: {
        project: {
          id: project.id,
          title: project.title,
          summary: project.summary,
          // The settings have them, and the project itself only when somebody edited it
          startDate: clock.chosenDay(project.project_settings?.startDate ?? project.startDate),
          endDate: clock.chosenDay(project.project_settings?.endDate ?? project.endDate),
          language: project.language,
          projectStatus: project.projectStatus
        },
        organization: organization ? {
          title: organization.title,
          // An own logo that cannot be embedded is given by its address; any other address is not given at all
          logoUrl: logoDataUrl || ownLogoAddress(safeHttpUrl(organization.logo_url), req.orgContext.organizationId)
        } : null,
        leadInstructor: leadInstructor ? {
          name: `${leadInstructor.instructor.firstName} ${leadInstructor.instructor.lastName}`.trim(),
          role: leadInstructor.instructorType
        } : null,
        participantCount,
        totalSessions: events.length,
        dailyNotes: dailyNotes.map(n => ({
          date: savedDay(n.date),
          keyHighlights: n.keyHighlights,
          challenges: n.challenges,
          sessionNotes: n.sessionNotes,
          author: n.author,
          authorRole: n.authorRole
        })),
        learningSummary,
        summaryNotice,
        sessionNotesByDate,
        attendance: {
          byDate: Object.entries(attendanceByDate)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, data]) => ({ date, ...data })),
          totals: {
            present: totalPresent,
            late: totalLate,
            absent: totalAbsent,
            scheduled: totalScheduled
          }
        },
        needsAnalysis: needsAnalysis ? {
          problemStatement: needsAnalysis.problemStatement,
          rootCauses: needsAnalysis.rootCauses || [],
          desiredOutcome: needsAnalysis.desiredOutcome,
          successMetrics: needsAnalysis.successMetrics || []
        } : null,
        parkingLotItems: parkingLotItems.map(item => ({
          id: item.id,
          type: item.type,
          title: item.title,
          priority: item.priority,
          status: item.status,
          reportedDate: item.reportedDate,
          solvedDate: item.solvedDate
        }))
      }
    });
  }
});
