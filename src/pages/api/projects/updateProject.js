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
import { PERSON_SUMMARY_FIELDS, ORGANIZATION_SUMMARY_FIELDS } from '../../../lib/api/responseFields.js';
import { scopedFindFirst, scopedFindUnique, scopedUpdate } from '../../../lib/prisma/scopedQueries.js';
import { ownsRecord, readSubOrganizationIds, toRecordId } from '../../../lib/prisma/tenancy.js';
import { withVisitingInstructorsReduced } from '../../../lib/projects/visitingInstructors.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';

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
    const {
      id,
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
      sharing,
      backgroundImg,
      color,
      projectStatus
    } = req.body;

    if (!id) {
      throw new ValidationError('Project ID is required');
    }

    // Verify project ownership
    const existingProject = await scopedFindUnique(orgContext, 'projects', {
      where: { id: parseInt(id) }
    });

    if (!existingProject) {
      throw new NotFoundError('Project not found');
    }

    // Build update data object - only include fields that were provided
    // The training recipient and the curriculum a project is given must be the caller's
    // organization's. Both are checked before anything is written.
    const recipientId = await namedRecordId(trainingRecipientId, 'Training recipient', (query) =>
      scopedFindFirst(orgContext, 'training_recipients', query)
    );
    const newCurriculumId = await namedRecordId(curriculumId, 'Curriculum', (query) =>
      scopedFindFirst(orgContext, 'curriculums', query)
    );
    const subOrganizationIds = readSubOrganizationIds(orgContext);
    const ownContent = { sub_organizationId: { in: subOrganizationIds } };

    const updateData = {};
    
    if (title !== undefined) updateData.title = title;
    if (description !== undefined) updateData.summary = description;
    if (type !== undefined) updateData.projectType = type;
    if (tags !== undefined) updateData.tags = tags;
    if (startDate !== undefined) updateData.startDate = new Date(startDate);
    if (endDate !== undefined) updateData.endDate = new Date(endDate);
    if (language !== undefined) updateData.language = language;
    if (location !== undefined) updateData.location = location;
    if (trainingRecipientId !== undefined) updateData.trainingRecipientId = recipientId;
    if (sharing !== undefined) updateData.published = sharing;
    if (backgroundImg !== undefined) updateData.backgroundImg = backgroundImg;
    if (color !== undefined) updateData.color = color;
    if (projectStatus !== undefined) updateData.projectStatus = projectStatus;

    // Update the project with org scoping
    const updatedProject = await scopedUpdate(orgContext, 'projects', {
      where: {
        id: existingProject.id
      },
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

    // If trainingRecipientId was updated, update all enrollments to match
    if (recipientId) {
      // Update all project_participants enrollments for this project
      const updateResult = await prisma.project_participants.updateMany({
        where: {
          projectId: existingProject.id
        },
        data: {
          trainingRecipientId: recipientId
        }
      });

    }

    // Handle curriculum update
    if (curriculumId !== undefined) {
      // First, remove the project's links to the organization's own curriculums
      await prisma.project_curriculums.deleteMany({
        where: {
          projectId: existingProject.id,
          curriculum: ownContent
        }
      });

      // If a new curriculum is provided, create the association
      if (newCurriculumId) {
        await prisma.project_curriculums.create({
          data: {
            projectId: existingProject.id,
            curriculumId: newCurriculumId
          }
        });
      }
    }

    res.status(200).json({
      success: true,
      message: 'Project updated successfully',
      project: {
        ...updatedProject,
        training_recipient: ownsRecord(updatedProject.training_recipient?.sub_organizationId, subOrganizationIds)
          ? updatedProject.training_recipient
          : null,
        project_instructors: withVisitingInstructorsReduced(updatedProject.project_instructors, subOrganizationIds)
      }
    });
    } catch (error) {
      console.error('Error updating project:', error);
      throw error;
    }
  }
});