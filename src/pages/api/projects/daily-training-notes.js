import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { LONG, day, id, listOf, optional, text } from '../../../lib/api/accepts.js';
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

/** Saves the notes of a day: what is sent of them, or a new note */
async function saveNote(req, res) {
  const { projectId, date } = req.query;

  await verifyProjectAccess(req.orgContext, projectId);

  const { keyHighlights, challenges, sessionNotes, author, authorRole } = req.body;
  const sent = { keyHighlights, challenges, sessionNotes, author, authorRole };

  const upsertedNote = await prisma.daily_training_notes.upsert({
    where: { projectId_date: { date, projectId } },
    update: { ...sent, updatedAt: new Date(), updatedBy: req.orgContext.userId },
    create: { ...sent, date, projectId, createdBy: req.orgContext.userId }
  });

  return res.status(200).json(upsertedNote);
}

const query = { projectId: id('The project\'s number'), date: day('The day') };
/** An empty line in a list is no reason to refuse the day */
const lines = (what) => optional(listOf(what, optional(text('a line of it'), { empty: '' })), { empty: [] });
const save = {
  query,
  body: {
    keyHighlights: lines('The list of highlights'),
    challenges: lines('The list of challenges'),
    sessionNotes: optional(text('The notes of the sessions', { max: LONG })),
    author: optional(text('The author')),
    authorRole: optional(text('The author\'s role'))
  }
};

export default createHandler({
  accepts: {
    GET: { query: { ...query, date: optional(query.date) } },
    POST: save,
    PUT: save,
    DELETE: { query }
  },
  GET: async (req, res) => {
    const { projectId, date } = req.query;

    await verifyProjectAccess(req.orgContext, projectId);

    if (date) {
      const dailyNote = await prisma.daily_training_notes.findUnique({
        where: {
          projectId_date: {
            date,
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

  POST: saveNote,

  PUT: saveNote,

  DELETE: async (req, res) => {
    const { projectId, date } = req.query;

    await verifyProjectAccess(req.orgContext, projectId);

    await prisma.daily_training_notes.delete({
      where: {
        projectId_date: {
          date,
          projectId
        }
      }
    });

    return res.status(200).json({ message: 'Daily training note deleted successfully' });
  }
});
