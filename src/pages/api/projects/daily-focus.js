import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { day, id, optional, text } from '../../../lib/api/accepts.js';
import { NotFoundError, ValidationError } from '../../../lib/errors/index.js';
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

/** Saves the focus of a day, in place of the one before */
async function saveFocus(req, res) {
  const { projectId, date } = req.query;
  const focus = req.body.focus.trim();
  if (!focus) throw new ValidationError('The focus is missing');

  await verifyProjectAccess(req.orgContext, projectId);

  const upsertedFocus = await prisma.daily_focus.upsert({
    where: {
      date_projectId: {
        date,
        projectId
      }
    },
    update: {
      focus,
      updatedAt: new Date(),
      updatedBy: req.orgContext.userId
    },
    create: {
      date,
      focus,
      projectId,
      createdBy: req.orgContext.userId
    }
  });

  return res.status(200).json(upsertedFocus);
}

const query = { projectId: id('The project\'s number'), date: day('The day') };
const save = { query, body: { focus: text('The focus', { max: 500 }) } };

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

    if (!date) {
      const allFocus = await prisma.daily_focus.findMany({
        where: { projectId },
        orderBy: { date: 'asc' }
      });
      return res.status(200).json(allFocus);
    }

    const focus = await prisma.daily_focus.findUnique({
      where: {
        date_projectId: {
          date,
          projectId
        }
      }
    });

    return res.status(200).json(focus);
  },

  POST: saveFocus,

  PUT: saveFocus,

  DELETE: async (req, res) => {
    const { projectId, date } = req.query;

    await verifyProjectAccess(req.orgContext, projectId);

    await prisma.daily_focus.delete({
      where: {
        date_projectId: {
          date,
          projectId
        }
      }
    });

    return res.status(200).json({ message: 'Daily focus deleted successfully' });
  }
});
