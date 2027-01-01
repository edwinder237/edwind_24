/**
 * ============================================
 * PUT /api/projects/updateProject
 * ============================================
 *
 * Changes a project: only what the request names. The answer is the project as the list of projects has it.
 *
 * Body: id, and any of the fields of CHANGED_PROJECT
 * Response: { success: true, message, project }
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { CHANGED_PROJECT, PROJECT_LIST_FIELDS } from '../../../lib/projects/projectFields.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { PUT: { body: { id: id('The project\'s number'), ...CHANGED_PROJECT } } },
  PUT: async (req, res) => {
    const { trainingRecipientId, curriculumId, replacedCurriculumId } = req.body;

    const project = await req.db.projects.findUnique({
      where: { id: req.body.id },
      select: { id: true, trainingRecipientId: true }
    });
    if (!project) {
      throw new NotFoundError('Project not found');
    }

    const ownRecipient = (recipientId) => req.db.training_recipients.findUnique({ where: { id: recipientId }, select: { id: true } });

    // The training recipient. The one the project already has is not a change, whoever it
    // belongs to; a new one must be the caller's organization's.
    let changesRecipient = trainingRecipientId !== undefined && trainingRecipientId !== project.trainingRecipientId;
    if (changesRecipient && trainingRecipientId !== null && !(await ownRecipient(trainingRecipientId))) {
      throw new NotFoundError('Training recipient not found');
    }
    // One of another organization isn't shown, so a form sends it back empty: no change either.
    if (changesRecipient && trainingRecipientId === null) changesRecipient = Boolean(await ownRecipient(project.trainingRecipientId));

    // The curriculum. A project can have several. Naming one adds it when the project does not
    // have it yet; `replacedCurriculumId` says which one it takes the place of. Every other link
    // stays, and nothing is removed that the request does not name.
    const addsCurriculum = Boolean(curriculumId) && !(await req.db.project_curriculums.findFirst({
      where: { projectId: project.id, curriculumId },
      select: { id: true }
    }));
    if (addsCurriculum && !(await req.db.curriculums.findUnique({ where: { id: curriculumId }, select: { id: true } }))) {
      throw new NotFoundError('Curriculum not found');
    }
    // Only a curriculum of the organization's: an older link to another one's isn't shown, so nobody chose to replace it
    const removesCurriculum = curriculumId !== undefined && Boolean(replacedCurriculumId) && replacedCurriculumId !== curriculumId
      && Boolean(await req.db.curriculums.findUnique({ where: { id: replacedCurriculumId }, select: { id: true } }));

    // All of it or none of it
    const updatedProject = await req.db.$transaction(async (tx) => {
      // A new training recipient applies to the project's enrolments too
      if (changesRecipient && trainingRecipientId !== null) {
        await tx.project_participants.updateMany({
          where: { projectId: project.id },
          data: { trainingRecipientId }
        });
      }

      if (removesCurriculum) {
        await tx.project_curriculums.deleteMany({
          where: { projectId: project.id, curriculumId: replacedCurriculumId }
        });
      }

      if (addsCurriculum) {
        await tx.project_curriculums.createMany({
          data: [{ projectId: project.id, curriculumId }],
          skipDuplicates: true
        });
      }

      return tx.projects.update({
        where: { id: project.id },
        data: {
          title: req.body.title,
          summary: req.body.description,
          projectType: req.body.type,
          tags: req.body.tags,
          startDate: req.body.startDate,
          endDate: req.body.endDate,
          language: req.body.language,
          location: req.body.location,
          ...(changesRecipient && { trainingRecipientId }),
          published: req.body.sharing,
          backgroundImg: req.body.backgroundImg,
          color: req.body.color,
          projectStatus: req.body.projectStatus
        },
        select: PROJECT_LIST_FIELDS
      });
    });

    res.status(200).json({
      success: true,
      message: 'Project updated successfully',
      project: projectAnswer(updatedProject, readSubOrganizationIds(req.orgContext))
    });
  }
});
