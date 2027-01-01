import { createHandler } from '../../../lib/api/createHandler';
import { day, id, optional, text } from '../../../lib/api/accepts.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { ValidationError } from '../../../lib/errors/index.js';

/** Saves the focus of a day, in place of the one before */
async function saveFocus(req, res) {
  const { projectId, date } = req.query;
  const focus = req.body.focus.trim();
  if (!focus) throw new ValidationError('The focus is missing');

  await requireProject(req, projectId, { select: { id: true } });

  const upsertedFocus = await req.db.daily_focus.upsert({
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

    await requireProject(req, projectId, { select: { id: true } });

    if (!date) {
      const allFocus = await req.db.daily_focus.findMany({
        where: { projectId },
        orderBy: { date: 'asc' }
      });
      return res.status(200).json(allFocus);
    }

    const focus = await req.db.daily_focus.findUnique({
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

    await requireProject(req, projectId, { select: { id: true } });

    await req.db.daily_focus.delete({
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
