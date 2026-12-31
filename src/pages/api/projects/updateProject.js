/**
 * ============================================
 * PUT /api/projects/updateProject
 * ============================================
 *
 * Updates an existing project.
 * FIXED: Previously updated any project without org validation.
 *
 * Body:
 * - id (required): Project ID
 * - title, description, dates, status, etc.
 *
 * Response:
 * {
 *   success: true,
 *   project: {...}
 * }
 */

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { PERSON_SUMMARY_FIELDS, ORGANIZATION_SUMMARY_FIELDS } from '../../../lib/api/responseFields.js';
import { scopedFindFirst, scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { fieldWritingElsewhere, projectWhere, readSubOrganizationIds, toRecordId, withOwn } from '../../../lib/prisma/tenancy.js';
import { withVisitingInstructorsReduced } from '../../../lib/projects/visitingInstructors.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

// The id of a record named in the request, when it is one of the caller's organization; null
// when none is named. Anything else is "not found".
async function namedRecordId(value, label, find) {
  if (value === undefined || value === null || value === '') return null;
  const id = toRecordId(value);
  const record = id === null ? null : await find({ where: { id }, select: { id: true } });
  if (!record) throw new NotFoundError(`${label} not found`);
  return record.id;
}

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const { orgContext } = req;

    try {
    const id = requireId(req.body.id, 'The project\'s number');
    const {
      title,
      description,
      type,
      tags,
      startDate,
      endDate,
      language,
      location,
      trainingRecipientId,
      curriculumId,
      replacedCurriculumId,
      sharing,
      backgroundImg,
      color,
      projectStatus
    } = req.body;

    // Verify project ownership
    const existingProject = await scopedFindUnique(orgContext, 'projects', {
      where: { id }
    });

    if (!existingProject) {
      throw new NotFoundError('Project not found');
    }

    const subOrganizationIds = readSubOrganizationIds(orgContext);
    const ownContent = { sub_organizationId: { in: subOrganizationIds } };

    // The training recipient. The one the project already has is not a change, whoever it
    // belongs to; a new one must be the caller's organization's.
    // One of another organization isn't shown, so a form sends it back empty: no change either.
    const wantedRecipientId = toRecordId(trainingRecipientId) ?? (trainingRecipientId || null);
    const hidesRecipient = wantedRecipientId === null && existingProject.trainingRecipientId !== null
      && !(await scopedFindFirst(orgContext, 'training_recipients', { where: { id: existingProject.trainingRecipientId }, select: { id: true } }));
    const recipientChanges = trainingRecipientId !== undefined && !hidesRecipient && wantedRecipientId !== existingProject.trainingRecipientId;
    const recipientId = recipientChanges
      ? await namedRecordId(trainingRecipientId, 'Training recipient', (query) => scopedFindFirst(orgContext, 'training_recipients', query))
      : null;

    // The curriculum. A project can have several. Naming one adds it when the project does not
    // have it yet; `replacedCurriculumId` says which one it takes the place of. Every other link
    // stays, and nothing is removed that the request does not name.
    const wantedCurriculumId = toRecordId(curriculumId);
    const alreadyLinked = wantedCurriculumId !== null && await prisma.project_curriculums.findFirst({
      where: { projectId: existingProject.id, curriculumId: wantedCurriculumId },
      select: { id: true }
    });
    const addedCurriculumId = alreadyLinked
      ? null
      : await namedRecordId(curriculumId, 'Curriculum', (query) => scopedFindFirst(orgContext, 'curriculums', query));
    const replacedId = toRecordId(replacedCurriculumId);
    const removedCurriculumId = curriculumId !== undefined && replacedId !== wantedCurriculumId ? replacedId : null;

    // Only the fields the request names are changed
    const updateData = {};
    
    if (title !== undefined) updateData.title = title;
    if (description !== undefined) updateData.summary = description;
    if (type !== undefined) updateData.projectType = type;
    if (tags !== undefined) updateData.tags = tags;
    if (startDate !== undefined) updateData.startDate = new Date(startDate);
    if (endDate !== undefined) updateData.endDate = new Date(endDate);
    if (language !== undefined) updateData.language = language;
    if (location !== undefined) updateData.location = location;
    if (recipientChanges) updateData.trainingRecipientId = recipientId;
    if (sharing !== undefined) updateData.published = sharing;
    if (backgroundImg !== undefined) updateData.backgroundImg = backgroundImg;
    if (color !== undefined) updateData.color = color;
    if (projectStatus !== undefined) updateData.projectStatus = projectStatus;

    const misplaced = fieldWritingElsewhere('projects', updateData);
    if (misplaced) {
      throw new ValidationError(`The field "${misplaced}" cannot be written this way`);
    }

    // All of it or none of it
    const updatedProject = await prisma.$transaction(async (tx) => {
      // A new training recipient applies to the project's enrolments too
      if (recipientId) {
        await tx.project_participants.updateMany({
          where: { projectId: existingProject.id },
          data: { trainingRecipientId: recipientId }
        });
      }

      if (removedCurriculumId) {
        await tx.project_curriculums.deleteMany({
          where: { projectId: existingProject.id, curriculumId: removedCurriculumId, curriculum: ownContent }
        });
      }

      if (addedCurriculumId) {
        await tx.project_curriculums.createMany({
          data: [{ projectId: existingProject.id, curriculumId: addedCurriculumId }],
          skipDuplicates: true
        });
      }

      return tx.projects.update({
        where: projectWhere(existingProject.id, subOrganizationIds),
        data: updateData,
        include: {
          // Named fields only: the whole user or organisation row is never sent with a project
          user: { select: PERSON_SUMMARY_FIELDS },
          training_recipient: true,
          project_settings: true,
          sub_organization: {
            include: {
              organization: { select: ORGANIZATION_SUMMARY_FIELDS }
            }
          },
          project_instructors: {
            include: {
              instructor: true
            }
          },
          project_curriculums: {
            where: { curriculum: ownContent },
            include: {
              curriculum: true
            }
          },
          participants: true,
          groups: true,
          events: true
        }
      });
    });

    res.status(200).json({
      success: true,
      message: 'Project updated successfully',
      project: {
        ...withOwn(updatedProject, ['training_recipient'], subOrganizationIds),
        project_instructors: withVisitingInstructorsReduced(updatedProject.project_instructors, subOrganizationIds)
      }
    });
    } catch (error) {
      logFailure('Error updating project:', error, req);
      throw error;
    }
  }
});