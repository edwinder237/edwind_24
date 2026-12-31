import { createHandler } from '../../../lib/api/createHandler';
import prisma from "../../../lib/prisma";
import { scopedCreate, scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import { toRecordId } from '../../../lib/prisma/tenancy.js';
import { requireResourceCapacity, checkResourceCapacity } from "../../../lib/features/featureMiddleware";
import { RESOURCES } from "../../../lib/features/featureAccess";
import { withVerifiedIdentity } from "../../../lib/auth/sessionIdentity.js";
import { logFailure } from '../../../lib/errors/errorLog.js';

const handler = createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { newProject } = req.body;

  if (!newProject || typeof newProject !== 'object' || Array.isArray(newProject)) {
    return res.status(400).json({ error: 'Project details are required' });
  }

  // Check monthly project quota if subscription context is available
  if (req.subscription && req.resourceUsage) {
    const monthlyCapacity = await checkResourceCapacity(req, RESOURCES.PROJECTS_PER_MONTH, 1);
    if (!monthlyCapacity.hasCapacity) {
      return res.status(403).json({
        error: 'Resource limit exceeded',
        resource: 'projects_per_month',
        message: `You have reached your monthly project creation limit`,
        current: monthlyCapacity.current,
        limit: monthlyCapacity.limit,
        available: monthlyCapacity.available,
        upgradeUrl: '/upgrade'
      });
    }
  }

  const { orgContext } = req;

  // The creator is the signed-in user: never a value from the request, never another user.
  const creator = await prisma.user.findUnique({
    where: { workos_user_id: orgContext.userId },
    select: { id: true, sub_organizationId: true }
  });

  if (!creator) {
    return res.status(403).json({ error: 'Your account is not set up to create projects' });
  }

  // The sub-organization: the one asked for when it is the caller's, otherwise the caller's own.
  // One that belongs to another organization is refused.
  const subOrganizationIds = orgContext.subOrganizationIds;
  let subOrganizationId;
  if (newProject.sub_organizationId !== undefined && newProject.sub_organizationId !== null) {
    subOrganizationId = toRecordId(newProject.sub_organizationId);
    if (subOrganizationId === null || !subOrganizationIds.includes(subOrganizationId)) {
      return res.status(403).json({ error: 'Sub-organization does not belong to your organization' });
    }
  } else {
    subOrganizationId = subOrganizationIds.includes(creator.sub_organizationId) ? creator.sub_organizationId : subOrganizationIds[0];
  }

  if (!subOrganizationId) {
    return res.status(400).json({ error: 'No sub-organization available for this organization' });
  }

  // Records the project links to must belong to the caller's organization too.
  let trainingRecipientId = null;
  if (newProject.trainingRecipientId) {
    const recipientId = toRecordId(newProject.trainingRecipientId);
    const recipient = recipientId === null ? null : await scopedFindFirst(orgContext, 'training_recipients', {
      where: { id: recipientId },
      select: { id: true }
    });
    if (!recipient) {
      return res.status(400).json({ error: 'Training recipient not found' });
    }
    trainingRecipientId = recipient.id;
  }

  let curriculum = null;
  if (newProject.curriculumId) {
    const curriculumId = toRecordId(newProject.curriculumId);
    curriculum = curriculumId === null ? null : await scopedFindFirst(orgContext, 'curriculums', {
      where: { id: curriculumId },
      include: {
        curriculum_courses: true,
        supportActivities: true
      }
    });
    if (!curriculum) {
      return res.status(400).json({ error: 'Curriculum not found' });
    }
  }

  let instructorId = null;
  if (newProject.instructorId) {
    const requestedInstructorId = toRecordId(newProject.instructorId);
    const instructor = requestedInstructorId === null ? null : await scopedFindFirst(orgContext, 'instructors', {
      where: { id: requestedInstructorId },
      select: { id: true }
    });
    if (!instructor) {
      return res.status(400).json({ error: 'Instructor not found' });
    }
    instructorId = instructor.id;
  }

  const projectData = {
    cuid: newProject.cuid,
    title: newProject.title,
    summary: newProject.summary,
    duration: newProject.duration || 30,
    tags: newProject.tags,
    projectType: newProject.projectType,
    projectCategory: newProject.projectCategory || "CategoryB",
    projectStatus: newProject.projectStatus || "In Progress",
    backgroundImg: newProject.backgroundImg || "image_url.jpg",
    color: newProject.color || "#3498db",
    language: newProject.language,
    location: newProject.location,
    published: newProject.published,
    lastUpdated: new Date(),
    updatedby: creator.id,
    CreatedBy: creator.id, // Note: using CreatedBy (capital C) as per schema
    sub_organizationId: subOrganizationId,
    ...(trainingRecipientId && {
      trainingRecipientId
    })
  };

  try {
    // Create the project first
    const createdProject = await scopedCreate(orgContext, 'projects', projectData);

    // If startDate and endDate are provided, create project_settings
    if (newProject.startDate || newProject.endDate) {
      await prisma.project_settings.create({
        data: {
          projectId: createdProject.id,
          startDate: newProject.startDate ? new Date(newProject.startDate) : null,
          endDate: newProject.endDate ? new Date(newProject.endDate) : null,
          startOfDayTime: "09:00",
          endOfDayTime: "17:00", 
          lunchTime: "12:00-13:00",
          timezone: newProject.timezone || "UTC",
          workingDays: ["monday", "tuesday", "wednesday", "thursday", "friday"],
          createdBy: creator.id
        }
      });
    }

    // If a curriculum was chosen, link it
    if (curriculum) {
      let curriculumIdToLink = curriculum.id;

      // If the default curriculum was selected, clone it with a project-specific name
      if (newProject.isDefaultCurriculum) {
        const projectTitle = (newProject.title || 'Untitled Project').substring(0, 200);
        const curriculumTitle = `${projectTitle} - Curriculum`;

        const newCurriculum = await scopedCreate(orgContext, 'curriculums', {
          title: curriculumTitle,
          description: curriculum.description,
          isDefault: false,
          sub_organizationId: subOrganizationId
        });

        if (curriculum.curriculum_courses.length > 0) {
          await prisma.curriculum_courses.createMany({
            data: curriculum.curriculum_courses.map(cc => ({
              curriculumId: newCurriculum.id,
              courseId: cc.courseId
            }))
          });
        }

        if (curriculum.supportActivities.length > 0) {
          await prisma.supportActivities.createMany({
            data: curriculum.supportActivities.map(sa => ({
              title: sa.title,
              description: sa.description,
              duration: sa.duration,
              materials: sa.materials,
              curriculumId: newCurriculum.id
            }))
          });
        }

        curriculumIdToLink = newCurriculum.id;
      }

      await prisma.project_curriculums.create({
        data: {
          projectId: createdProject.id,
          curriculumId: curriculumIdToLink
        }
      });
    }

    // If instructorId is provided, create project_instructors relationship
    if (instructorId) {
      await prisma.project_instructors.create({
        data: {
          projectId: createdProject.id,
          instructorId,
          instructorType: 'main'
        }
      });
    }

    res.status(200).json({
      message: "Project created and saved to database",
      projectId: createdProject.id
    });
  } catch (error) {
    logFailure('Error creating project:', error, req);
    res.status(500).json({ error: "Internal Server Error" });
  }
  }
});

// Wrap with resource capacity check for projects.
// The capacity check looks the caller up before createHandler runs, so the session is verified first.
export default withVerifiedIdentity(requireResourceCapacity(RESOURCES.PROJECTS, 1)(handler));
