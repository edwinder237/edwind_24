import { createHandler } from '../../../lib/api/createHandler';
import { formOf } from '../../../lib/api/accepts.js';
import { readTimeZone } from '../../../lib/api/requestFields.js';
import { NEW_PROJECT_SETTINGS } from '../../../lib/constants.js';
import prisma from "../../../lib/prisma";
import { scopedCreate, scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import { ownContent, subOrganizationForNew } from '../../../lib/prisma/tenancy.js';
import { NEW_PROJECT } from '../../../lib/projects/projectFields.js';
import { RESOURCES, WITHOUT_SUBSCRIPTION } from "../../../lib/features/featureAccess";
import { enforceResourceLimit } from "../../../lib/features/subscriptionService";
import { contentOfCurriculum } from '../../../lib/learning/copies.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { PROJECT_STATUS } from '../../../constants/index.js';

/**
 * A new project, with its settings, its curriculum and its instructor. It is made in one go: when one of them
 * can't be saved, there is no project either, and the form can be sent again.
 */
export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { newProject: formOf('The project', NEW_PROJECT) } } },
  POST: async (req, res) => {
    const { orgContext, body: { newProject } } = req;

    // The limits are the ones of the organization that the project is made in
    for (const [resource, message] of [[RESOURCES.PROJECTS], [RESOURCES.PROJECTS_PER_MONTH, 'You have reached your monthly project creation limit']]) {
      const limitCheck = await enforceResourceLimit(orgContext.organizationId, resource, 1, { otherwise: WITHOUT_SUBSCRIPTION });
      if (!limitCheck.allowed) return res.status(limitCheck.status).json({ ...limitCheck.body, ...(message && { message }) });
    }

    // The creator is the signed-in user: never a value from the request, never another user.
    const creator = await prisma.user.findUnique({
      where: { workos_user_id: orgContext.userId },
      select: { id: true }
    });

    if (!creator) {
      return res.status(403).json({ error: 'Your account is not set up to create projects' });
    }

    // The sub-organization: the one asked for when it is the caller's, otherwise the selected one.
    // One that belongs to another organization is refused.
    const subOrganizationId = newProject.sub_organizationId ?? subOrganizationForNew(orgContext);
    if (!subOrganizationId) {
      return res.status(400).json({ error: 'No sub-organization available for this organization' });
    }
    if (!orgContext.subOrganizationIds.includes(subOrganizationId)) {
      return res.status(403).json({ error: 'Sub-organization does not belong to your organization' });
    }

    // Records the project links to must belong to the caller's organization too.
    const { trainingRecipientId, curriculumId, instructorId } = newProject;
    const [recipient, curriculum, instructor] = await Promise.all([
      trainingRecipientId && scopedFindFirst(orgContext, 'training_recipients', { where: { id: trainingRecipientId }, select: { id: true } }),
      curriculumId && scopedFindFirst(orgContext, 'curriculums', {
        where: { id: curriculumId },
        include: {
          // A copy links the organization's own courses
          curriculum_courses: { where: { course: ownContent(orgContext.subOrganizationIds) } },
          supportActivities: true
        }
      }),
      instructorId && scopedFindFirst(orgContext, 'instructors', { where: { id: instructorId }, select: { id: true } })
    ]);
    if (trainingRecipientId && !recipient) throw new ValidationError('Training recipient not found');
    if (curriculumId && !curriculum) throw new ValidationError('Curriculum not found');
    if (instructorId && !instructor) throw new ValidationError('Instructor not found');

    const { startDate, endDate } = newProject;
    const timezone = readTimeZone(newProject.timezone, 'The time zone');

    const projectData = {
      cuid: newProject.cuid,
      title: newProject.title,
      summary: newProject.summary,
      duration: newProject.duration || 30,
      tags: newProject.tags,
      projectType: newProject.projectType,
      projectCategory: newProject.projectCategory || "CategoryB",
      projectStatus: PROJECT_STATUS.PLANNING,
      backgroundImg: newProject.backgroundImg || "image_url.jpg",
      color: newProject.color || "#3498db",
      language: newProject.language,
      location: newProject.location,
      published: newProject.published,
      lastUpdated: new Date(),
      updatedby: creator.id,
      CreatedBy: creator.id, // Note: using CreatedBy (capital C) as per schema
      sub_organizationId: subOrganizationId,
      trainingRecipientId: recipient?.id
    };

    // A default curriculum is a model for others: the project gets a copy of its own, with its courses and support activities
    const ownCurriculum = curriculum && (newProject.isDefaultCurriculum ? {
      curriculum: {
        create: {
          title: `${newProject.title} - Curriculum`,
          description: curriculum.description,
          isDefault: false,
          sub_organizationId: subOrganizationId,
          ...contentOfCurriculum(curriculum, orgContext.userId)
        }
      }
    } : { curriculumId: curriculum.id });

    const { id: projectId } = await scopedCreate(orgContext, 'projects', projectData, {
      select: { id: true },
      madeTogether: {
        ...((startDate || endDate || timezone) && {
          project_settings: { create: { ...NEW_PROJECT_SETTINGS, startDate, endDate, timezone: timezone ?? NEW_PROJECT_SETTINGS.timezone, createdBy: creator.id } }
        }),
        ...(ownCurriculum && { project_curriculums: { create: [ownCurriculum] } }),
        ...(instructor && { project_instructors: { create: [{ instructorId: instructor.id, instructorType: 'main' }] } })
      }
    });

    res.status(200).json({
      message: "Project created and saved to database",
      projectId
    });
  }
});
