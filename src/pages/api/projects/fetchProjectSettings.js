/**
 * ============================================
 * POST /api/projects/fetchProjectSettings
 * ============================================
 *
 * Returns comprehensive project settings and available resources.
 * FIXED: Previously leaked project settings across organizations.
 *
 * Body:
 * - projectId (required): Project ID to fetch settings for
 *
 * Response:
 * {
 *   success: true,
 *   data: {
 *     project: {...},
 *     settings: {...},
 *     availableRoles: [...],
 *     availableInstructors: [...],
 *     etc.
 *   }
 * }
 */

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { NEW_PROJECT_SETTINGS } from '../../../lib/constants.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { importablePlans } from '../../../lib/projects/agendaImport.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { projectId } = req.body;

    if (!projectId) {
      throw new ValidationError('Project ID is required');
    }

    try {
    const ids = readSubOrganizationIds(req.orgContext);
    const own = { sub_organizationId: { in: ids } };

    // The caller's organization's project, with its settings and basic related data
    const project = projectAnswer(await requireProject(req, projectId, {
      include: {
        // Include project settings
        project_settings: true,
        
        // Include organization
        sub_organization: {
          select: {
            id: true,
            title: true,
            description: true,
            organizationId: true,
          }
        },
        
        // Include training recipient
        training_recipient: {
          select: {
            id: true,
            name: true,
            description: true,
            contactPerson: true,
            email: true,
            phone: true,
            address: true,
            website: true,
            industry: true,
            sub_organizationId: true,
          }
        },
        
        // Include project instructors
        project_instructors: {
          include: {
            instructor: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                phone: true,
                bio: true,
                profileImage: true,
                status: true,
                sub_organizationId: true,
              }
            }
          }
        },
        
        // Include project topics
        project_topics: {
          where: { topic: own },
          include: {
            topic: {
              select: {
                id: true,
                title: true,
                description: true,
                color: true,
                icon: true,
                isActive: true,
                sub_organizationId: true,
              }
            }
          }
        },
        
        // Include project curriculums
        project_curriculums: {
          where: { curriculum: own },
          include: {
            curriculum: {
              select: {
                id: true,
                cuid: true,
                title: true,
                description: true,
                createdAt: true,
                updatedAt: true,
                sub_organizationId: true,
              }
            }
          }
        },
        
        // Include basic counts
        _count: {
          select: {
            participants: true,
            events: true,
            groups: true,
          }
        }
      }
    }), ids);
    
    // Fetch all available resources in parallel (no dependencies between them)
    const [
      availableRoles,
      trainingPlans,
      availableTrainingRecipients,
      availableTopics,
      availableCurriculums,
      availableInstructors
    ] = await Promise.all([
      prisma.sub_organization_participant_role.findMany({
        where: {
          sub_organizationId: project.sub_organizationId,
          isActive: true
        },
        select: {
          id: true,
          title: true,
          description: true,
        },
        orderBy: {
          title: 'asc'
        }
      }),
      prisma.training_plans.findMany({
        where: importablePlans(ids, project.id),
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          totalDays: true,
          curriculumId: true,
          curriculum: { select: { title: true } },
          // Ids and not _count: Prisma counts the items of every plan there is, and this is asked on every project page
          days: { select: { modules: { select: { id: true } } } }
        },
        orderBy: {
          title: 'asc'
        }
      }),
      prisma.training_recipients.findMany({
        where: {
          sub_organizationId: project.sub_organizationId
        },
        select: {
          id: true,
          name: true,
          description: true,
          contactPerson: true,
          email: true,
          phone: true,
          address: true,
          website: true,
          industry: true,
        },
        orderBy: {
          name: 'asc'
        }
      }),
      prisma.topics.findMany({
        where: {
          sub_organizationId: project.sub_organizationId,
          isActive: true
        },
        select: {
          id: true,
          title: true,
          description: true,
          color: true,
          icon: true,
          isActive: true,
        },
        orderBy: {
          title: 'asc'
        }
      }),
      prisma.curriculums.findMany({
        where: {
          sub_organizationId: project.sub_organizationId
        },
        select: {
          id: true,
          cuid: true,
          title: true,
          description: true,
          createdAt: true,
          updatedAt: true,
          curriculum_courses: {
            select: { id: true }
          },
          project_curriculums: {
            select: { id: true }
          }
        },
        orderBy: {
          title: 'asc'
        }
      }),
      prisma.instructors.findMany({
        where: {
          sub_organizationId: project.sub_organizationId,
          status: 'active'
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          bio: true,
          profileImage: true,
          status: true,
        },
        orderBy: {
          firstName: 'asc'
        }
      })
    ]);
    
    // Format the response
    const settingsData = {
      success: true,
      data: {
        // Project info
        project: {
          id: project.id,
          title: project.title,
          summary: project.summary,
          status: project.projectStatus,
          startDate: project.startDate,
          endDate: project.endDate,
          trainingRecipientId: project.trainingRecipientId,
          sub_organizationId: project.sub_organizationId,
          tags: project.tags,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
          organization: project.sub_organization,
          training_recipient: project.training_recipient,
          counts: project._count
        },
        
        // Project settings
        settings: project.project_settings || {
          startDate: project.startDate,
          endDate: project.endDate,
          ...NEW_PROJECT_SETTINGS
        },
        
        // Available roles
        availableRoles: availableRoles,
        
        // Available training recipients
        availableTrainingRecipients: availableTrainingRecipients,
        
        // Available topics
        availableTopics: availableTopics,
        
        // Available curriculums
        availableCurriculums: availableCurriculums.map(c => ({
          id: c.id,
          cuid: c.cuid,
          title: c.title,
          description: c.description,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          courseCount: c.curriculum_courses?.length || 0,
          projectCount: c.project_curriculums?.length || 0
        })),
        
        // Available instructors
        availableInstructors: availableInstructors.map(instructor => ({
          id: instructor.id,
          firstName: instructor.firstName,
          lastName: instructor.lastName,
          fullName: `${instructor.firstName} ${instructor.lastName}`,
          email: instructor.email,
          phone: instructor.phone,
          bio: instructor.bio,
          profileImage: instructor.profileImage,
          status: instructor.status,
        })),
        
        // Training plans
        trainingPlans: trainingPlans.map(plan => ({
          id: plan.id,
          title: plan.title,
          description: plan.description,
          status: plan.status,
          totalDays: plan.totalDays,
          actualDays: plan.days.length,
          totalItems: plan.days.reduce((items, day) => items + day.modules.length, 0),
          curriculumId: plan.curriculumId,
          curriculumTitle: plan.curriculum.title
        })),
        
        // Project instructors
        projectInstructors: project.project_instructors?.map(pi => ({
          id: pi.id,
          instructorId: pi.instructorId,
          instructorType: pi.instructorType,
          role: pi.role,
          status: pi.status,
          assignedAt: pi.assignedAt,
          instructor: {
            id: pi.instructor.id,
            firstName: pi.instructor.firstName,
            lastName: pi.instructor.lastName,
            fullName: `${pi.instructor.firstName} ${pi.instructor.lastName}`,
            email: pi.instructor.email,
            phone: pi.instructor.phone,
            bio: pi.instructor.bio,
            profileImage: pi.instructor.profileImage,
            status: pi.instructor.status,
          }
        })) || [],
        
        // Project topics
        projectTopics: project.project_topics?.map(pt => ({
          id: pt.id,
          topicId: pt.topicId,
          projectId: pt.projectId,
          assignedAt: pt.assignedAt,
          topic: {
            id: pt.topic.id,
            title: pt.topic.title,
            description: pt.topic.description,
            color: pt.topic.color,
            icon: pt.topic.icon,
            isActive: pt.topic.isActive,
          }
        })) || [],
        
        // Project curriculums
        projectCurriculums: project.project_curriculums?.map(pc => ({
          id: pc.id,
          curriculumId: pc.curriculumId,
          projectId: pc.projectId,
          assignedAt: pc.assignedAt,
          curriculum: {
            id: pc.curriculum.id,
            cuid: pc.curriculum.cuid,
            title: pc.curriculum.title,
            description: pc.curriculum.description,
            createdAt: pc.curriculum.createdAt,
            updatedAt: pc.curriculum.updatedAt,
          }
        })) || [],
        
        // Summary
        summary: {
          participantCount: project._count.participants,
          eventCount: project._count.events,
          groupCount: project._count.groups,
          trainingPlanCount: trainingPlans.length,
          roleCount: availableRoles.length,
          instructorCount: project.project_instructors?.length || 0,
          topicCount: project.project_topics?.length || 0,
          curriculumCount: project.project_curriculums?.length || 0
        }
      },
      timestamp: new Date().toISOString()
    };
    
    return res.status(200).json(settingsData);

    } catch (error) {
      logFailure('Error fetching project settings:', error, req);
      throw error;
    }
  }
});