import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireDate, requireId } from '../../../lib/api/requestFields.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';

async function verifyProjectAccess(orgContext, projectId) {
  const project = await scopedFindUnique(orgContext, 'projects', {
    where: { id: projectId }
  });
  if (!project) {
    throw new NotFoundError('Project not found');
  }
  return project;
}

export default createHandler({
  GET: async (req, res) => {
    const projectId = requireId(req.query.projectId, 'The project\'s number');
    const { date } = req.query;

    await verifyProjectAccess(req.orgContext, projectId);

    if (date) {
      const dailyNote = await prisma.daily_training_notes.findUnique({
        where: {
          projectId_date: {
            date: requireDate(date, 'The day'),
            projectId
          }
        }
      });
      return res.status(200).json(dailyNote);
    }

    const dailyNotes = await prisma.daily_training_notes.findMany({
      where: { projectId },
      orderBy: { date: 'desc' }
    });
    return res.status(200).json(dailyNotes);
  },

  POST: async (req, res) => {
    const projectId = requireId(req.query.projectId, 'The project\'s number');
    const day = requireDate(req.query.date, 'The day');

    await verifyProjectAccess(req.orgContext, projectId);

    const { keyHighlights, challenges, sessionNotes, author, authorRole } = req.body;

    const upsertedNote = await prisma.daily_training_notes.upsert({
      where: {
        projectId_date: {
          date: day,
          projectId
        }
      },
      update: {
        keyHighlights: keyHighlights || [],
        challenges: challenges || [],
        sessionNotes: sessionNotes || null,
        author: author || null,
        authorRole: authorRole || null,
        updatedAt: new Date(),
        updatedBy: req.orgContext.userId
      },
      create: {
        date: day,
        projectId,
        keyHighlights: keyHighlights || [],
        challenges: challenges || [],
        sessionNotes: sessionNotes || null,
        author: author || null,
        authorRole: authorRole || null,
        createdBy: req.orgContext.userId
      }
    });

    return res.status(200).json(upsertedNote);
  },

  PUT: async (req, res) => {
    const projectId = requireId(req.query.projectId, 'The project\'s number');
    const day = requireDate(req.query.date, 'The day');

    await verifyProjectAccess(req.orgContext, projectId);

    const { keyHighlights, challenges, sessionNotes, author, authorRole } = req.body;

    const upsertedNote = await prisma.daily_training_notes.upsert({
      where: {
        projectId_date: {
          date: day,
          projectId
        }
      },
      update: {
        keyHighlights: keyHighlights || [],
        challenges: challenges || [],
        sessionNotes: sessionNotes || null,
        author: author || null,
        authorRole: authorRole || null,
        updatedAt: new Date(),
        updatedBy: req.orgContext.userId
      },
      create: {
        date: day,
        projectId,
        keyHighlights: keyHighlights || [],
        challenges: challenges || [],
        sessionNotes: sessionNotes || null,
        author: author || null,
        authorRole: authorRole || null,
        createdBy: req.orgContext.userId
      }
    });

    return res.status(200).json(upsertedNote);
  },

  DELETE: async (req, res) => {
    const projectId = requireId(req.query.projectId, 'The project\'s number');
    const day = requireDate(req.query.date, 'The day');

    await verifyProjectAccess(req.orgContext, projectId);

    await prisma.daily_training_notes.delete({
      where: {
        projectId_date: {
          date: day,
          projectId
        }
      }
    });

    return res.status(200).json({ message: 'Daily training note deleted successfully' });
  }
});
