import prisma from "../../../lib/prisma";
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number') } } },
  POST: async (req, res) => {
    const { projectId } = req.body;

    // Get all curriculums for this project: the organisation's own project only
    const ownIds = subOrgIdsOf(req.orgContext);
    const project = ownIds.length === 0 ? null : await prisma.projects.findFirst({
      where: { id: projectId, sub_organizationId: { in: ownIds } },
      select: {
        project_curriculums: {
          select: {
            curriculum: {
              select: {
                id: true,
                title: true
              }
            }
          }
        }
      }
    });

    if (!project) throw new NotFoundError('Project not found');

    // Get all support activities for all curriculums in this project
    const curriculumIds = project.project_curriculums.map(pc => pc.curriculum.id);

    if (curriculumIds.length === 0) {
      return res.status(200).json({
        success: true,
        supportActivities: []
      });
    }

    const supportActivities = await prisma.supportActivities.findMany({
      where: {
        curriculumId: {
          in: curriculumIds
        },
        // Only support activities of the organisation's own curriculums
        curriculum: { sub_organizationId: { in: ownIds } },
        isActive: true
      },
      include: {
        curriculum: {
          select: {
            id: true,
            title: true
          }
        }
      },
      orderBy: [
        { activityType: 'asc' },
        { title: 'asc' }
      ]
    });

    res.status(200).json({
      success: true,
      supportActivities
    });
  }
});
